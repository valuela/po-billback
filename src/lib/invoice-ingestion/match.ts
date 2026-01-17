import type { MatchResult, PoLineItem, SB, UiLineItem } from "./types";

type PurchasedProductRow = {
  id: string;
  po_number: string | null;
  purchased_vendor_id: string | null;
  order_items: unknown; // text[] of order_item.unique_id
};

type OrderItemRow = {
  unique_id: string | null;
  product_name: string | null;
  quantity: number | null;
  final_price: number | null;
  final_total: number | null;
};

function normalizeText(s: string) {
  return s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ");
}

function tokenSimilarity(a: string, b: string) {
  const aa = normalizeText(a);
  const bb = normalizeText(b);
  const A = new Set(aa.split(" ").filter(Boolean));
  const B = new Set(bb.split(" ").filter(Boolean));
  if (A.size === 0 || B.size === 0) return 0;

  let inter = 0;
  for (const t of A) if (B.has(t)) inter++;

  const union = A.size + B.size - inter;
  return union === 0 ? 0 : inter / union;
}

function safeNumber(v: unknown): number | null {
  if (typeof v !== "number") return null;
  if (!Number.isFinite(v)) return null;
  return v;
}

function normalizePo(po: string) {
  return po.trim().toUpperCase().replace(/\s+/g, "");
}

function basePo(po: string) {
  return po
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "")
    .replace(/([-\/])\d+$/, "");
}

function calcMoneyCloseScore(invoiceTotal: number | null, poTotal: number | null) {
  if (invoiceTotal == null || poTotal == null) return 0;
  const diff = Math.abs(invoiceTotal - poTotal);
  const denom = Math.max(1, Math.abs(poTotal));
  const pct = diff / denom;

  if (pct <= 0.005) return 25; // <=0.5%
  if (pct <= 0.02) return 18;  // <=2%
  if (pct <= 0.05) return 10;  // <=5%
  return 0;
}

function coerceStringArray(v: unknown): string[] {
  if (!v) return [];

  if (Array.isArray(v)) {
    return v
      .map((x) => (typeof x === "string" ? x : String(x ?? "")).trim())
      .filter(Boolean);
  }

  if (typeof v === "string") {
    try {
      const parsed = JSON.parse(v);
      if (Array.isArray(parsed)) {
        return parsed
          .map((x) => (typeof x === "string" ? x : String(x ?? "")).trim())
          .filter(Boolean);
      }
    } catch {
      // ignore
    }
  }

  return [];
}

async function fetchPurchasedProductCandidates(params: {
  supabase: SB;
  poNumber: string;
  vendorText: string;
}): Promise<PurchasedProductRow[]> {
  const { supabase, poNumber, vendorText } = params;

  // 1) Exact PO
  if (poNumber.trim()) {
    const exact = await supabase
      .from("purchased_products")
      .select("id, po_number, purchased_vendor_id, order_items")
      .eq("po_number", poNumber)
      .limit(25);

    if (!exact.error && exact.data?.length) {
      return exact.data as PurchasedProductRow[];
    }

    // 2) Base PO prefix fallback
    const base = basePo(poNumber);
    if (base && base !== poNumber) {
      const baseRes = await supabase
        .from("purchased_products")
        .select("id, po_number, purchased_vendor_id, order_items")
        .ilike("po_number", `${base}%`)
        .limit(25);

      if (!baseRes.error && baseRes.data?.length) {
        return baseRes.data as PurchasedProductRow[];
      }
    }
  }

  // 3) Vendor fallback (weak)
  const v = vendorText.trim();
  if (v) {
    const fallback = await supabase
      .from("purchased_products")
      .select("id, po_number, purchased_vendor_id, order_items")
      .ilike("purchased_vendor_id", `%${v}%`)
      .limit(25);

    if (!fallback.error && fallback.data?.length) {
      return fallback.data as PurchasedProductRow[];
    }
  }

  return [];
}

async function fetchOrderItemsByUniqueIds(params: {
  supabase: SB;
  orderItemIds: string[];
}): Promise<OrderItemRow[]> {
  const { supabase, orderItemIds } = params;
  if (orderItemIds.length === 0) return [];

  const ids = orderItemIds.slice(0, 300);

  const res = await supabase
    .from("order_item")
    .select("unique_id, product_name, quantity, final_price, final_total")
    .in("unique_id", ids)
    .limit(500);

  if (res.error || !res.data) return [];
  return res.data as OrderItemRow[];
}

function computePoTotal(items: OrderItemRow[]) {
  let sum = 0;
  let hasAny = false;

  for (const it of items) {
    const finalTotal = safeNumber(it.final_total);
    const finalPrice = safeNumber(it.final_price);
    const qty = safeNumber(it.quantity);

    if (finalTotal != null) {
      sum += finalTotal;
      hasAny = true;
      continue;
    }

    if (finalPrice != null && qty != null) {
      sum += finalPrice * qty;
      hasAny = true;
    }
  }

  return hasAny ? sum : null;
}

function mapPoItems(items: OrderItemRow[]): PoLineItem[] {
  return items.map((it) => ({
    uniqueId: String(it.unique_id ?? "").trim(),
    productName: String(it.product_name ?? "(Unnamed item)").trim(),
    qty: safeNumber(it.quantity) ?? 0,
    unitPrice: safeNumber(it.final_price),
    lineTotal: safeNumber(it.final_total),
  }));
}

function countMatchedLineItems(invoiceItems: UiLineItem[], poItems: PoLineItem[]) {
  const usedPo = new Set<number>();
  let matched = 0;

  for (const inv of invoiceItems) {
    let bestIdx = -1;
    let bestSim = 0;

    for (let i = 0; i < poItems.length; i++) {
      if (usedPo.has(i)) continue;
      const sim = tokenSimilarity(inv.description, poItems[i].productName);
      if (sim > bestSim) {
        bestSim = sim;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0 && bestSim >= 0.42) {
      usedPo.add(bestIdx);
      matched++;
    }
  }

  return matched;
}

export async function matchInvoiceToPurchasedProducts(params: {
  supabase: SB;
  poNumber: string;
  vendorText: string;
  invoiceTotal: number | null;
  invoiceItems: UiLineItem[];
}): Promise<MatchResult> {
  const { supabase, poNumber, vendorText, invoiceTotal, invoiceItems } = params;

  const candidates = await fetchPurchasedProductCandidates({
    supabase,
    poNumber,
    vendorText,
  });

  if (candidates.length === 0) {
    return {
      status: "No Match",
      score: 0,
      bestMatch: null,
      reasons: ["No candidate POs found in purchased_products."],
      lineItemSummary: {
        invoiceLineCount: invoiceItems.length,
        poLineCount: 0,
        matchedLineCount: 0,
      },
    };
  }

  let bestScore = -1;
  let best: PurchasedProductRow | null = null;
  let bestReasons: string[] = [];
  let bestPoTotal: number | null = null;
  let bestPoItems: PoLineItem[] = [];
  let bestOrderItemIds: string[] = [];
  let bestMatched = 0;

  for (const row of candidates) {
    const reasons: string[] = [];
    let score = 0;

    const rowPo = row.po_number ?? "";
    const rowVendorId = row.purchased_vendor_id ?? "";

    // PO scoring
    if (poNumber.trim() && rowPo.trim()) {
      if (normalizePo(poNumber) === normalizePo(rowPo)) {
        score += 60;
        reasons.push("Exact PO# match");
      } else if (basePo(poNumber) && basePo(poNumber) === basePo(rowPo)) {
        score += 40;
        reasons.push("Base PO# match (suffix variation)");
      } else {
        reasons.push("PO# differs");
      }
    }

    // Vendor similarity
    if (vendorText.trim() && rowVendorId.trim()) {
      const sim = tokenSimilarity(vendorText, rowVendorId);
      score += Math.round(sim * 15);
      reasons.push(`Vendor similarity: ${(sim * 100).toFixed(0)}%`);
    }

    // Pull PO line items using purchased_products.order_items[] -> order_item.unique_id
    const orderItemIds = coerceStringArray(row.order_items);
    const poItemsRaw = await fetchOrderItemsByUniqueIds({ supabase, orderItemIds });

    const poTotal = computePoTotal(poItemsRaw);
    score += calcMoneyCloseScore(invoiceTotal, poTotal);

    const poItems = mapPoItems(poItemsRaw);
    const matchedLineCount = countMatchedLineItems(invoiceItems, poItems);

    if (invoiceItems.length > 0 && poItems.length > 0) {
      const ratio = matchedLineCount / Math.max(1, invoiceItems.length);
      score += Math.round(ratio * 25);
      reasons.push(`Line item similarity: ${(ratio * 100).toFixed(0)}%`);
    }

    score = Math.min(100, score);

    if (score > bestScore) {
      bestScore = score;
      best = row;
      bestReasons = reasons;
      bestPoTotal = poTotal;
      bestPoItems = poItems;
      bestOrderItemIds = orderItemIds;
      bestMatched = matchedLineCount;
    }
  }

  if (!best) {
    return {
      status: "No Match",
      score: 0,
      bestMatch: null,
      reasons: ["Unable to evaluate candidates."],
      lineItemSummary: {
        invoiceLineCount: invoiceItems.length,
        poLineCount: 0,
        matchedLineCount: 0,
      },
    };
  }

  const status =
    bestScore >= 85 ? "Matched" : bestScore >= 55 ? "Needs Review" : "No Match";

  return {
    status,
    score: bestScore,
    bestMatch: {
      purchasedProductId: best.id,
      poNumber: best.po_number ?? "",
      vendorId: best.purchased_vendor_id ?? "",
      poTotal: bestPoTotal,
      orderItemIds: bestOrderItemIds,
      poItems: bestPoItems,
    },
    reasons: bestReasons,
    lineItemSummary: {
      invoiceLineCount: invoiceItems.length,
      poLineCount: bestPoItems.length,
      matchedLineCount: bestMatched,
    },
  };
}
