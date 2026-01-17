import { GoogleGenAI, Type } from "@google/genai";
import { createRequire } from "node:module";
import type { GeminiExtraction, UiLineItem } from "./types";

// pdf-parse is CommonJS
const require = createRequire(import.meta.url);
const pdfParse: (buffer: Buffer) => Promise<{ text?: string }> =
  require("pdf-parse");

function safeNumber(v: unknown): number | null {
  if (typeof v !== "number") return null;
  if (!Number.isFinite(v)) return null;
  return v;
}

export function mapExtractionToUi(extraction: GeminiExtraction): {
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
    totalAmount: safeNumber(extraction.total),
    notes: extraction.notes ?? null,
    items,
  };
}

export async function extractInvoiceWithGemini(params: {
  fileName: string;
  buffer: Buffer;
}) {
  const { fileName, buffer } = params;

  const apiKey = process.env.GEMINI_API_KEY ?? "";
  if (!apiKey) throw new Error("Missing GEMINI_API_KEY");

  // 1) Parse text from PDF (fast + cheap)
  let text = "";
  const isPdf = fileName.toLowerCase().endsWith(".pdf");
  if (isPdf) {
    const parsed = await pdfParse(buffer);
    text = (parsed.text ?? "").trim();
  }

  // If scanned PDF = no text
  if (!text) {
    const extraction: GeminiExtraction = {
      vendor_name: null,
      invoice_number: null,
      po_number: null,
      invoice_date: null,
      total: null,
      currency: null,
      line_items: [],
      notes:
        "No readable PDF text found. Might be scanned. Add Vision fallback later.",
    };
    return { extraction };
  }

  // 2) Gemini extraction
  const ai = new GoogleGenAI({ apiKey });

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

  const resp = await ai.models.generateContent({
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

  const rawJson = resp.text ?? "{}";

  let extraction: GeminiExtraction;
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

  return { extraction };
}
