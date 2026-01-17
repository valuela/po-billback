import type { MatchResult, SB, UiLineItem } from "./types";

export async function saveIngestedInvoice(params: {
  supabase: SB;
  fileName: string;
  storagePath: string;

  vendor: string;
  invoiceNumber: string;
  poNumber: string;
  invoiceDate: string;
  totalAmount: number | null;

  items: UiLineItem[];
  match: MatchResult;
}) {
  const {
    supabase,
    fileName,
    storagePath,
    vendor,
    invoiceNumber,
    poNumber,
    invoiceDate,
    totalAmount,
    items,
    match,
  } = params;

  // 1) Save invoice header
  const insertInvoice = await supabase
    .from("ingested_invoices")
    .insert({
      file_name: fileName,
      storage_path: storagePath,

      vendor,
      invoice_number: invoiceNumber,
      po_number: poNumber,
      invoice_date: invoiceDate,
      total_amount: totalAmount,

      status: match.status,
      match_score: match.score,
      matched_purchased_product_id: match.bestMatch?.purchasedProductId ?? null,
    })
    .select("id")
    .single();

  if (insertInvoice.error || !insertInvoice.data) {
    throw new Error(
      `Failed to insert ingested_invoices: ${insertInvoice.error?.message ?? "Unknown"}`
    );
  }

  const invoiceId = insertInvoice.data.id as string;

  // 2) Save invoice items
  if (items.length > 0) {
    const payload = items.map((it) => ({
      invoice_id: invoiceId,
      description: it.description,
      qty: it.qty,
      unit_price: it.unitPrice,
      line_total: it.lineTotal,
    }));

    const insertItems = await supabase
      .from("ingested_invoice_items")
      .insert(payload);

    if (insertItems.error) {
      throw new Error(
        `Failed to insert ingested_invoice_items: ${insertItems.error.message}`
      );
    }
  }

  return { invoiceId };
}
