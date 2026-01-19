import { NextResponse } from "next/server";

import { makeServiceSupabaseClient } from "@/lib/invoice-ingestion/supabase";
import {
  extractInvoiceWithGemini,
  mapExtractionToUi,
} from "@/lib/invoice-ingestion/extract";
import { matchInvoiceToPurchasedProducts } from "@/lib/invoice-ingestion/match";
import { saveIngestedInvoice } from "@/lib/invoice-ingestion/persist";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Body = {
  fileName: string;
  storagePath: string;
};

export async function POST(req: Request) {
  try {
    const supabase = makeServiceSupabaseClient();

    const body = (await req.json()) as Partial<Body>;
    const fileName = body.fileName?.trim() ?? "";
    const storagePath = body.storagePath?.trim() ?? "";

    if (!fileName || !storagePath) {
      return NextResponse.json(
        { ok: false, error: "Missing fileName or storagePath" },
        { status: 400 }
      );
    }

    // 1) Download PDF from Supabase Storage
    const dl = await supabase.storage.from("invoices").download(storagePath);

    if (dl.error || !dl.data) {
      return NextResponse.json(
        {
          ok: false,
          error: `Storage download failed: ${dl.error?.message ?? "Unknown"}`,
        },
        { status: 500 }
      );
    }

    const ab = await dl.data.arrayBuffer();
    const buffer = Buffer.from(ab);

    // 2) Extract via Gemini
    const { extraction } = await extractInvoiceWithGemini({
      fileName,
      buffer,
    });

    const ui = mapExtractionToUi(extraction);

    // 3) Match to purchased_products + order_item
    const match = await matchInvoiceToPurchasedProducts({
      supabase,
      poNumber: ui.poNumber,
      vendorText: ui.vendor,
      invoiceTotal: ui.totalAmount,
      invoiceItems: ui.items,
    });

    // 4) Save to DB tables (ingested_invoices + ingested_invoice_items)
    await saveIngestedInvoice({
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

    // 5) Return result for UI row update
    return NextResponse.json({
      ok: true,
      result: {
        id: crypto.randomUUID(),
        fileName,
        storagePath,

        status: match.status,
        vendor: ui.vendor,
        invoiceNumber: ui.invoiceNumber,
        poNumber: ui.poNumber,
        invoiceDate: ui.invoiceDate,
        totalAmount: ui.totalAmount,
        confidence: match.score,
        notes: ui.notes,
        items: ui.items,

        match,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Unknown server error";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
