// src/lib/invoice-ingestion/types.ts
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/supabase";

export type SB = SupabaseClient<Database>;

export type GeminiLineItem = {
  description?: string | null;
  quantity?: number | null;
  unit_price?: number | null;
  amount?: number | null;
  sku?: string | null;
};

export type GeminiExtraction = {
  vendor_name?: string | null;
  invoice_number?: string | null;
  po_number?: string | null;
  invoice_date?: string | null;
  total?: number | null;
  currency?: string | null;
  line_items?: GeminiLineItem[];
  notes?: string | null;
};

export type UiLineItem = {
  description: string;
  qty: number;
  unitPrice: number;
  lineTotal: number;
};

export type MatchStatus = "Matched" | "Needs Review" | "No Match";

export type PoLineItem = {
  uniqueId: string;
  productName: string;
  qty: number;
  unitPrice: number | null;
  lineTotal: number | null;
};

export type MatchResult = {
  status: MatchStatus;
  score: number;
  bestMatch: {
    purchasedProductId: string;
    poNumber: string;
    vendorId: string;
    poTotal: number | null;
    orderItemIds: string[];
    poItems: PoLineItem[];
  } | null;
  reasons: string[];
  lineItemSummary: {
    invoiceLineCount: number;
    poLineCount: number;
    matchedLineCount: number;
  };
};

export type UiResult = {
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

  match: MatchResult;
};
