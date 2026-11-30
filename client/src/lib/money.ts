// Exact money maths for Mauli Packaging bills.
//
// All money is integer paise. All division rounding is round-half-up done in
// integer arithmetic — no floats ever touch a money value.
//
// Rules (from the business):
//   Line Amount = Qty x Rate
//   Sub Total   = sum of lines
//   Tax         = round-half-up(Sub Total x GST% )
//   Intra-state: CGST = round-half-up(Tax / 2), SGST = Tax - CGST
//                (so CGST + SGST always equals Tax exactly)
//   Inter-state: IGST = Tax, CGST = SGST = 0
//   Grand Total = Sub Total + Tax + Forwarding Charges

export interface BillItemInput {
  l: string;
  w: string;
  h: string;
  /** Free-text description (PARTS bills). Empty on packing bills. */
  desc: string;
  hsn: string;
  qty: number;
  ratePaise: number;
}

// ---------------------------------------------------------------------------
// The second bill type: PARTS bills (made rarely, e.g. Bill 70 for
// RIJ Engineering). Free-text descriptions instead of LxWxH sizes, HSN
// 39239090, GST 18%, and Mauli's bank details printed on the bill.
// ---------------------------------------------------------------------------

export type BillType = "PACKING" | "PARTS";

export const PARTS_HSN = "39239090";
export const PARTS_GST_BPS = 1800;
export const PARTS_BANK_NAME = "Pavna Sahakari Bank Ltd, Pune Chimbali";
export const PARTS_BANK_ACCOUNT = "010110200000569";
export const PARTS_BANK_IFSC = "PSBL0000010";

/** The bank block exactly as printed on paper Bill 70, in the totals
    block beside SUB TOTAL (three lines, paper wording kept verbatim). */
export const PARTS_BANK_LINES = [
  `BANK DETAIL:- Current Account No:-${PARTS_BANK_ACCOUNT}`,
  "Bank Name : Pavna sahakari bank Ltd Pune Chimbali Phata",
  `IFSC CODE:- ${PARTS_BANK_IFSC}`,
];

export interface BillTotals {
  lines: { item: BillItemInput; amountPaise: number }[];
  subTotalPaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  taxPaise: number;
  forwardingPaise: number;
  grandTotalPaise: number;
}

/** Round half-up of numerator/denominator for non-negative integers. */
export function roundHalfUpDiv(numerator: number, denominator: number): number {
  // floor((2n + d) / 2d) == round-half-up(n/d) for n, d >= 0
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/** Parse a user-typed rupee amount ("515", "515.5", "515.50") into paise. Returns null when invalid. */
export function parseRupeesToPaise(text: string): number | null {
  const t = text.trim().replace(/,/g, "");
  if (t === "") return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [whole = "0", frac = ""] = t.split(".");
  const paise = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  return Number.isSafeInteger(paise) ? paise : null;
}

/** Parse a percent like "5", "18", "2.5" into basis points (500, 1800, 250). */
export function parsePercentToBps(text: string): number | null {
  const t = text.trim();
  if (t === "") return null;
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const [whole = "0", frac = ""] = t.split(".");
  const bps = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  return Number.isSafeInteger(bps) ? bps : null;
}

/** Basis points -> percent label: 500 -> "5", 250 -> "2.5", 1800 -> "18". */
export function bpsToPercentLabel(bps: number): string {
  const whole = Math.floor(bps / 100);
  const frac = bps % 100;
  if (frac === 0) return String(whole);
  const fracStr = String(frac).padStart(2, "0").replace(/0+$/, "");
  return `${whole}.${fracStr}`;
}

/** Paise -> rupees part (integer) and paise part (0-99), for the RS. / PS. columns. */
export function splitPaise(paise: number): { rs: number; ps: number } {
  return { rs: Math.floor(paise / 100), ps: paise % 100 };
}

/** Paise -> "17907.75" style plain string (no commas), PS blank when zero is handled by callers. */
export function paiseToPlain(paise: number): string {
  const { rs, ps } = splitPaise(paise);
  if (ps === 0) return String(rs);
  return `${rs}.${String(ps).padStart(2, "0")}`;
}

/** Paise -> sheet-style decimal exactly as typed on paper Bill 70:
    trailing zeros dropped — 2529900 -> "25299", 626850 -> "6268.5",
    3625216 -> "36252.16", rate 1050 -> "10.5". Used only on PARTS bills,
    whose paper original is a spreadsheet print with one AMOUNT column. */
export function paiseToSheet(paise: number): string {
  const { rs, ps } = splitPaise(paise);
  if (ps === 0) return String(rs);
  const frac = String(ps).padStart(2, "0").replace(/0+$/, "");
  return `${rs}.${frac}`;
}

/** Paise -> Indian-grouped display for app screens (not the bill): "17,907.75". */
export function paiseToDisplay(paise: number): string {
  const { rs, ps } = splitPaise(paise);
  const grouped = rs.toLocaleString("en-IN");
  if (ps === 0) return grouped;
  return `${grouped}.${String(ps).padStart(2, "0")}`;
}

export function computeTotals(
  items: BillItemInput[],
  gstRateBps: number,
  state: "MH" | "OTHER",
  forwardingPaise: number,
): BillTotals {
  const lines = items
    .filter((i) => i.qty > 0 && i.ratePaise > 0)
    .map((item) => ({ item, amountPaise: item.qty * item.ratePaise }));
  const subTotalPaise = lines.reduce((sum, l) => sum + l.amountPaise, 0);
  const taxPaise = roundHalfUpDiv(subTotalPaise * gstRateBps, 10000);
  let cgstPaise = 0;
  let sgstPaise = 0;
  let igstPaise = 0;
  if (state === "OTHER") {
    igstPaise = taxPaise;
  } else {
    cgstPaise = roundHalfUpDiv(taxPaise, 2);
    sgstPaise = taxPaise - cgstPaise;
  }
  return {
    lines,
    subTotalPaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    taxPaise,
    forwardingPaise,
    grandTotalPaise: subTotalPaise + taxPaise + forwardingPaise,
  };
}

/** Size label exactly as written on the bill: "1000 x 1200 x 150".
    Empty parts are skipped, so a partly-filled size never prints " x  x ". */
export function sizeLabel(item: { l: string; w: string; h: string }): string {
  return [item.l, item.w, item.h]
    .map((part) => part.trim())
    .filter((part) => part !== "")
    .join(" x ");
}

/** What the Description of Goods column shows for one item: the free-text
    description when the item has one (PARTS bills), else the LxWxH size
    (packing bills — unchanged). */
export function itemLabel(item: { l: string; w: string; h: string; desc?: string }): string {
  const desc = (item.desc ?? "").trim();
  return desc !== "" ? desc : sizeLabel(item);
}

// ---------------------------------------------------------------------------
// Amount in words (Indian system: Thousand, Lakh, Crore)
// ---------------------------------------------------------------------------

const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
  "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen",
  "Seventeen", "Eighteen", "Nineteen",
];
const TENS = [
  "", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety",
];

function twoDigits(n: number): string {
  if (n < 20) return ONES[n] ?? "";
  const t = TENS[Math.floor(n / 10)] ?? "";
  const o = ONES[n % 10] ?? "";
  return o ? `${t} ${o}` : t;
}

function threeDigits(n: number): string {
  const h = Math.floor(n / 100);
  const rest = n % 100;
  const parts: string[] = [];
  if (h > 0) parts.push(`${ONES[h] ?? ""} Hundred`);
  if (rest > 0) parts.push(twoDigits(rest));
  return parts.join(" ");
}

export function rupeesInWords(rupees: number): string {
  if (rupees === 0) return "Zero";
  const crore = Math.floor(rupees / 10000000);
  const lakh = Math.floor((rupees % 10000000) / 100000);
  const thousand = Math.floor((rupees % 100000) / 1000);
  const rest = rupees % 1000;
  const parts: string[] = [];
  if (crore > 0) parts.push(`${twoDigits(crore)} Crore`);
  if (lakh > 0) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest > 0) parts.push(threeDigits(rest));
  return parts.join(" ");
}

/** Full "Rs. in Words" text for a grand total in paise. */
export function amountInWords(paise: number): string {
  const { rs, ps } = splitPaise(paise);
  const rupeeWords = rupeesInWords(rs);
  if (ps === 0) return `${rupeeWords} Rupees Only`;
  return `${rupeeWords} Rupees And ${twoDigits(ps)} Paise Only`;
}

// ---------------------------------------------------------------------------
// Dates: stored 'YYYY-MM-DD', printed as on the paper bill: 15/1/2026
// ---------------------------------------------------------------------------

export function formatBillDate(iso: string): string {
  if (!iso) return "";
  const [y = "", m = "", d = ""] = iso.split("-");
  if (!y || !m || !d) return iso;
  return `${Number(d)}/${Number(m)}/${y}`;
}

export function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function monthKey(iso: string): string {
  return iso.slice(0, 7); // 'YYYY-MM'
}

export function monthLabel(key: string): string {
  const [y = "1970", m = "1"] = key.split("-");
  const names = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  return `${names[Number(m) - 1] ?? ""} ${y}`;
}
