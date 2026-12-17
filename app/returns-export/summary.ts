import type { ExportRow } from "./rows";

const MAX_NOTES = 5;

export interface ProductReturnRate {
  product: string;
  ordered: number;
  returned: number;
  /** Share of ordered units that were returned, from 0 to 1. */
  rate: number;
}

export interface ReturnNote {
  product: string;
  reasonCode: string;
  note: string;
}

export interface ExportSummary {
  products: ProductReturnRate[];
  notes: ReturnNote[];
}

/** Highest rate first. Products with equal rates go by units ordered. */
function returnRates(rows: ExportRow[]): ProductReturnRate[] {
  const products = new Map<string, ProductReturnRate>();
  for (const row of rows) {
    const key = row.productId ?? row.productTitle;
    const product = products.get(key) ?? {
      product: row.productTitle,
      ordered: 0,
      returned: 0,
      rate: 0,
    };
    product.ordered += 1;
    if (row.returned) product.returned += 1;
    product.rate = product.returned / product.ordered;
    products.set(key, product);
  }
  return [...products.values()].sort(
    (a, b) => b.rate - a.rate || b.ordered - a.ordered,
  );
}

/** Lowercase words of four or more letters, which skips ones like "the". */
function keywords(text: string): string[] {
  return text.toLowerCase().match(/\p{L}{4,}/gu) ?? [];
}

/**
 * Picks notes likely to say more than their reason code. Skips notes that
 * repeat a word from the reason, then takes the longest for each pair of
 * product and reason, so that one product or reason doesn't fill the list.
 */
function pickNotes(rows: ExportRow[]): ReturnNote[] {
  const longest = new Map<string, ReturnNote>();
  for (const row of rows) {
    const note = (row.returnCustomerNote ?? row.returnReasonNote)?.trim();
    const reasonCode = row.returnReasonCode;
    if (!note || !reasonCode) continue;

    const reasonWords = keywords(`${reasonCode} ${row.returnReason ?? ""}`);
    if (keywords(note).some((word) => reasonWords.includes(word))) continue;

    const key = `${row.productId ?? row.productTitle} ${reasonCode}`;
    if (note.length > (longest.get(key)?.note.length ?? 0)) {
      longest.set(key, { product: row.productTitle, reasonCode, note });
    }
  }
  return [...longest.values()]
    .sort((a, b) => b.note.length - a.note.length)
    .slice(0, MAX_NOTES);
}

/** Summarizes the rows of an export for the app's home page. */
export function summarize(rows: ExportRow[]): ExportSummary {
  return { products: returnRates(rows), notes: pickNotes(rows) };
}
