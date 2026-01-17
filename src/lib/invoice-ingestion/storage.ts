import type { SB } from "./types";

const BUCKET = "invoices";

function sanitizeFilename(name: string) {
  return name.replace(/[^\w.\-() ]+/g, "_");
}

export async function uploadInvoiceToStorage(params: {
  supabase: SB;
  fileName: string;
  bytes: Uint8Array;
  contentType?: string;
}) {
  const { supabase, fileName, bytes, contentType } = params;

  const storagePath = `invoice-ingestion/${crypto.randomUUID()}_${sanitizeFilename(
    fileName
  )}`;

  const { error } = await supabase.storage.from(BUCKET).upload(storagePath, bytes, {
    contentType: contentType || "application/octet-stream",
    upsert: false,
  });

  if (error) {
    throw new Error(`Storage upload failed: ${error.message}`);
  }

  return { storagePath };
}
