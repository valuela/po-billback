import { NextResponse } from "next/server";
import type { UiResult } from "@/lib/invoice-ingestion/types";

import { makeServiceSupabaseClient } from "@/lib/invoice-ingestion/supabase";
import { uploadInvoiceToStorage } from "@/lib/invoice-ingestion/storage";
import {
  extractInvoiceWithGemini,
  mapExtractionToUi,
} from "@/lib/invoice-ingestion/extract";
import { matchInvoiceToPurchasedProducts } from "@/lib/invoice-ingestion/match";
import { saveIngestedInvoice } from "@/lib/invoice-ingestion/persist";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isFile(v: unknown): v is File {
  return typeof v === "object" && v !== null && "arrayBuffer" in v;
}

export async function POST(req: Request) {
  try {
    const supabase = makeServiceSupabaseClient();

    const form = await req.formData();
    const files = form.getAll("files").filter(isFile);

    if (files.length === 0) {
      return NextResponse.json(
        { error: "No files received. Send FormData with key `files`." },
        { status: 400 }
      );
    }

    const results: UiResult[] = [];

    for (const f of files) {
      const fileName = f.name;

      // 1) read bytes
      const ab = await f.arrayBuffer();
      const buffer = Buffer.from(ab);

      // 2) upload storage (real upload)
      const { storagePath } = await uploadInvoiceToStorage({
        supabase,
        fileName,
        bytes: new Uint8Array(ab),
        contentType: f.type,
      });

      // 3) extract invoice fields + items via Gemini
      const { extraction } = await extractInvoiceWithGemini({
        fileName,
        buffer,
      });

      const ui = mapExtractionToUi(extraction);

      // 4) match invoice against purchased_products + order_item
      const match = await matchInvoiceToPurchasedProducts({
        supabase,
        poNumber: ui.poNumber,
        vendorText: ui.vendor,
        invoiceTotal: ui.totalAmount,
        invoiceItems: ui.items,
      });

      // ✅ 5) persist to DB tables (ingested_invoices + ingested_invoice_items)
      const { invoiceId } = await saveIngestedInvoice({
        supabase,
        fileName,
        storagePath,

        vendor: ui.vendor,
        invoiceNumber: ui.invoiceNumber,
        poNumber: ui.poNumber,
        invoiceDate: ui.invoiceDate,
        totalAmount: ui.totalAmount,

        items: ui.items,
        match,
      });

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

        match,

        // ✅ add this so Step 2 can load it later
        invoiceId,
      } as UiResult);
    }

    return NextResponse.json({ ok: true, results });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown server error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
