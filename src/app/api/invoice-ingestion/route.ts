import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { GoogleGenAI, Type } from "@google/genai";
import { createRequire } from "node:module";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BUCKET = "invoices";

// pdf-parse (CommonJS)
const require = createRequire(import.meta.url);
const pdfParse: (buffer: Buffer) => Promise<{ text?: string }> =
  require("pdf-parse");

type GeminiLineItem = {
  description?: string | null;
  quantity?: number | null;
  unit_price?: number | null;
  amount?: number | null;
  sku?: string | null;
};

type GeminiExtraction = {
  vendor_name?: string | null;
  invoice_number?: string | null;
  po_number?: string | null;
  invoice_date?: string | null;
  total?: number | null;
  currency?: string | null;
  line_items?: GeminiLineItem[];
  notes?: string | null;
};

type UiLineItem = {
  description: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
};

type UiResult = {
  id: string;
  fileName: string;
  storagePath: string;

  status: "Needs Review" | "Failed";
  vendor: string;
  invoiceNumber: string;
  poNumber: string;
  invoiceDate: string;
  totalAmount: number | null;
  notes: string | null;

  items: UiLineItem[];
};

function isFile(v: unknown): v is File {
  return typeof v === "object" && v !== null && "arrayBuffer" in v;
}

function safeString(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function sanitizeFilename(name: string) {
  return name.replace(/[^\w.\-() ]+/g, "_");
}

function mapToUi(extraction: GeminiExtraction): {
  vendor: string;
  invoiceNumber: string;
  poNumber: string;
  invoiceDate: string;
  totalAmount: number | null;
  notes: string | null;
  items: UiLineItem[];
} {
  const lineItems = Array.isArray(extraction.line_items)
    ? extraction.line_items
    : [];

  const items: UiLineItem[] = lineItems
    .map((li) => ({
      description: String(li.description ?? "").trim(),
      qty: Number(li.quantity ?? 0),
      unitPrice: Number(li.unit_price ?? 0),
      lineTotal: Number(li.amount ?? 0),
    }))
    .filter((x) => x.description.length > 0);

  return {
    vendor: extraction.vendor_name?.trim() || "Unknown",
    invoiceNumber: extraction.invoice_number?.trim() || "",
    poNumber: extraction.po_number?.trim() || "",
    invoiceDate: extraction.invoice_date?.trim() || "",
    totalAmount:
      typeof extraction.total === "number" && Number.isFinite(extraction.total)
        ? extraction.total
        : null,
    notes: extraction.notes ?? null,
    items,
  };
}

export async function POST(req: Request) {
  try {
    const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
    const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
    const GEMINI_API_KEY = process.env.GEMINI_API_KEY ?? "";

    if (!SUPABASE_URL || !SERVICE_KEY) {
      return NextResponse.json(
        {
          error:
            "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in env.",
        },
        { status: 500 }
      );
    }

    if (!GEMINI_API_KEY) {
      return NextResponse.json(
        { error: "Missing GEMINI_API_KEY in env." },
        { status: 500 }
      );
    }

    const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
      auth: { persistSession: false },
    });

    const ai = new GoogleGenAI({ apiKey: GEMINI_API_KEY });

    const form = await req.formData();
    const rawFiles = form.getAll("files");
    const files = rawFiles.filter(isFile);

    if (files.length === 0) {
      return NextResponse.json(
        { error: "No files received. Send FormData with key `files`." },
        { status: 400 }
      );
    }

    const results: UiResult[] = [];

    for (const f of files) {
      const fileName = safeString(f.name, "unknown-file");

      // 1) Read bytes once
      const ab = await f.arrayBuffer();
      const buffer = Buffer.from(ab);

      // 2) Save to Supabase Storage first
      const storagePath = `invoice-ingestion/${crypto.randomUUID()}_${sanitizeFilename(
        fileName
      )}`;

      const uploadRes = await supabase.storage.from(BUCKET).upload(storagePath, buffer, {
        contentType: f.type || "application/octet-stream",
        upsert: false,
      });

      if (uploadRes.error) {
        results.push({
          id: crypto.randomUUID(),
          fileName,
          storagePath,
          status: "Failed",
          vendor: "Unknown",
          invoiceNumber: "",
          poNumber: "",
          invoiceDate: "",
          totalAmount: null,
          notes: `Storage upload failed: ${uploadRes.error.message}`,
          items: [],
        });
        continue;
      }

      // 3) Extract text from readable PDF (cheap + fast)
      const isPdf =
        f.type === "application/pdf" || fileName.toLowerCase().endsWith(".pdf");

      let text = "";
      if (isPdf) {
        const parsed = await pdfParse(buffer);
        text = (parsed.text ?? "").trim();
      }

      if (!text) {
        results.push({
          id: crypto.randomUUID(),
          fileName,
          storagePath,
          status: "Needs Review",
          vendor: "Unknown",
          invoiceNumber: "",
          poNumber: "",
          invoiceDate: "",
          totalAmount: null,
          notes:
            "No readable PDF text found. This might be scanned. (Next step: add Gemini Vision fallback.)",
          items: [],
        });
        continue;
      }

      // 4) AI extraction (Gemini)
      const prompt = `
Extract invoice data from the text below.

Rules:
- Return JSON only.
- line_items is REQUIRED (can be empty only if truly not present).
- Do NOT guess values. Use null if unknown.
- Keep numbers as numbers (no currency symbols).
- line_items fields: description, quantity, unit_price, amount, sku (null if missing).

Invoice text:
${text.slice(0, 14000)}
`.trim();

      const geminiRes = await ai.models.generateContent({
        // ✅ Use the model you confirmed works for your key:
        model: "gemini-2.5-flash",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              vendor_name: { type: Type.STRING },
              invoice_number: { type: Type.STRING },
              po_number: { type: Type.STRING },
              invoice_date: { type: Type.STRING },
              total: { type: Type.NUMBER },
              currency: { type: Type.STRING },
              line_items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    description: { type: Type.STRING },
                    quantity: { type: Type.NUMBER },
                    unit_price: { type: Type.NUMBER },
                    amount: { type: Type.NUMBER },
                    sku: { type: Type.STRING },
                  },
                  required: ["description"],
                },
              },
              notes: { type: Type.STRING },
            },
            required: ["line_items"],
          },
        },
      });

      const rawJson = geminiRes.text ?? "";

      let extraction: GeminiExtraction = {};
      try {
        extraction = JSON.parse(rawJson) as GeminiExtraction;
      } catch {
        extraction = {
          vendor_name: null,
          invoice_number: null,
          po_number: null,
          invoice_date: null,
          total: null,
          currency: null,
          line_items: [],
          notes: "Gemini returned invalid JSON (parse failed).",
        };
      }

      const ui = mapToUi(extraction);

      results.push({
        id: crypto.randomUUID(),
        fileName,
        storagePath,
        status: "Needs Review",
        vendor: ui.vendor,
        invoiceNumber: ui.invoiceNumber,
        poNumber: ui.poNumber,
        invoiceDate: ui.invoiceDate,
        totalAmount: ui.totalAmount,
        notes: ui.notes,
        items: ui.items,
      });
    }

    return NextResponse.json({ ok: true, results });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown server error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
