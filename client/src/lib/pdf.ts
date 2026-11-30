// Hand-built vector PDF for one bill — the same layout as the paper GST
// invoice, drawn with real text and lines (never a photo/raster), so the PDF
// and WhatsApp share are always sharp at any zoom or print size.
//
// Page: A4 portrait (595.28 x 841.89 pt), margin 28 pt.
// ALL coordinates in this file are "points from the TOP of the page".
// PdfPage converts to PDF's bottom-up coordinates in exactly one place
// (line / rect / text) — mixing the two systems is what caused the old
// overlapping mess, so nothing outside PdfPage may do its own conversion.
//
// Layout: page 1 carries the full letterhead and To / Invoice block; the
// goods table then fills the rest of the page. Totals and the declaration
// block are anchored to the bottom of the LAST page. Long bills flow onto
// extra pages: each extra page repeats the table header, no item is lost,
// and the totals never share a page they do not fit on.

import {
amountInWords,
bpsToPercentLabel,
formatBillDate,
itemLabel,
paiseToSheet,
PARTS_BANK_LINES,
splitPaise,
type BillTotals,
type BillType,
} from "./money";

export interface PdfSettings {
  companyName: string;
  tagline: string;
  addressLine: string;
  propName: string;
  propPhone: string;
  gstin: string;
  terms: string;
  declaration: string;
}

export interface PdfBill {
  billType: BillType;
  invoiceNo: number;
  invoiceDate: string;
  challanNo: string;
  challanDate: string;
  poNo: string;
  poDate: string;
  companyName: string;
  address: string;
  gstin: string;
  codeNo: string;
  panNo: string;
  phone: string;
  state: "MH" | "OTHER";
  gstRateBps: number;
  forwardingPaise: number;
}

type Ctx2D = CanvasRenderingContext2D;
let measureCtx: Ctx2D | null = null;

function textWidth(text: string, font: string): number {
  if (!measureCtx) {
    measureCtx = document.createElement("canvas").getContext("2d");
  }
  if (!measureCtx) return text.length * 5;
  measureCtx.font = font;
  return measureCtx.measureText(text).width;
}

function escapePdf(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/[^\x20-\x7E]/g, " ");
}

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const M = 28; // margin
const RIGHT = PAGE_W - M;
const BOTTOM = PAGE_H - M; // lowest y (from top) the bill may use
const CONTENT_W = PAGE_W - 2 * M;

// Table column x-edges (from left margin), measured from the printed
// paper form: Sr 3.3%, Description 45.7%, HSN 11.9%, QTY 10.8%,
// RATE 11.2%, RS 13.1%, PS 4% of the bill width.
const COL = {
  sr: M,
  desc: M + 18,
  hsn: M + 264,
  qty: M + 328,
  rate: M + 386,
  rs: M + 447,
  ps: M + 518,
  end: RIGHT,
};
const COL_EDGES = [COL.sr, COL.desc, COL.hsn, COL.qty, COL.rate, COL.rs, COL.ps, COL.end];

// PARTS bills follow paper Bill 70 (a spreadsheet print): one AMOUNT
// column instead of RS./PS., wider QTY/RATE columns. Sr 5%, Description
// 37%, HSN 12%, QTY 16%, RATE 15%, AMOUNT 15% of the bill width.
const COLP = {
  sr: M,
  desc: M + 27,
  hsn: M + 227,
  qty: M + 291,
  rate: M + 378,
  amt: M + 458,
  end: RIGHT,
};
const COLP_EDGES = [COLP.sr, COLP.desc, COLP.hsn, COLP.qty, COLP.rate, COLP.amt, COLP.end];

const TABLE_HEADER_H = 26;
const ITEM_ROW_H = 19;
const TOTAL_ROW_H = 23;
const TOTAL_ROWS = 7;
const TOTALS_H = TOTAL_ROW_H * TOTAL_ROWS;

class PdfPage {
  ops: string[] = [];

  /** Horizontal/vertical rule. y values are points from the TOP. */
  line(x1: number, yTop1: number, x2: number, yTop2: number, width = 0.7) {
    const y1 = PAGE_H - yTop1;
    const y2 = PAGE_H - yTop2;
    this.ops.push(
      `${width.toFixed(2)} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`,
    );
  }

  /** Rectangle given by its TOP-left corner and size. */
  rect(x: number, yTop: number, w: number, h: number, width = 0.7) {
    const y = PAGE_H - yTop - h;
    this.ops.push(
      `${width.toFixed(2)} w ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re S`,
    );
  }

  text(
    text: string,
    x: number,
    yTop: number,
    opts: { size?: number; bold?: boolean; align?: "left" | "center" | "right" } = {},
  ) {
    if (!text) return;
    const size = opts.size ?? 10;
    const bold = opts.bold ?? false;
    const font = `${bold ? "bold " : ""}${size}px Arial`;
    let tx = x;
    if (opts.align === "center") tx = x - textWidth(text, font) / 2;
    if (opts.align === "right") tx = x - textWidth(text, font);
    // PDF y is from the bottom; yTop is from the top. Baseline sits size*0.8 below yTop.
    const baseline = PAGE_H - (yTop + size * 0.8);
    this.ops.push(
      `BT /${bold ? "F2" : "F1"} ${size} Tf ${tx.toFixed(2)} ${baseline.toFixed(2)} Td (${escapePdf(text)}) Tj ET`,
    );
  }

  /** Greedy word wrap using measured widths. */
  wrap(text: string, maxWidth: number, size: number, bold = false): string[] {
    const font = `${bold ? "bold " : ""}${size}px Arial`;
    const words = text.split(/\s+/).filter(Boolean);
    const lines: string[] = [];
    let current = "";
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (textWidth(next, font) <= maxWidth || !current) {
        current = next;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines;
  }
}

function rsPs(page: PdfPage, paise: number, yTop: number, bold = false) {
  const { rs, ps } = splitPaise(paise);
  page.text(String(rs), COL.ps - 4, yTop, { size: 10.5, bold, align: "right" });
  if (ps > 0) {
    page.text(String(ps).padStart(2, "0"), COL.end - 3, yTop, { size: 10.5, bold, align: "right" });
  }
}

/** Page 1 letterhead + To / Invoice block. Returns the y where the goods table header starts. */
function drawMainHeader(
  p: PdfPage,
  settings: PdfSettings,
  bill: PdfBill,
  termLines: string[],
  blockH: number,
): number {
  const cx = PAGE_W / 2;
  let y = M;

  // "GST - INVOICE" tab, sitting on the top border
  const tabW = 92;
  p.rect(cx - tabW / 2, y, tabW, 15, 0.9);
  p.text("GST - INVOICE", cx, y + 2.5, { size: 10.5, bold: true, align: "center" });
  y += 15;

  // Company name and address lines
  p.text(settings.companyName, cx, y + 2, { size: 33, bold: true, align: "center" });
  y += 42;
  p.text(settings.tagline, cx, y, { size: 11, bold: true, align: "center" });
  y += 17;
  p.text(settings.addressLine, cx, y, { size: 11.5, align: "center" });
  y += 17;
  const propLine = `Prop. ${settings.propName} : ${settings.propPhone},`;
  const gstLine = `GST NO. : ${settings.gstin}`;
  const propW = textWidth(propLine, "bold 12px Arial");
  const gstW = textWidth(gstLine, "bold 12px Arial");
  const startX = cx - (propW + 14 + gstW) / 2;
  p.text(propLine, startX, y, { size: 12, bold: true });
  p.text(gstLine, startX + propW + 14, y, { size: 12, bold: true });
  y += 24;

  // --- To / Invoice block (divider at 52.7% of the width, as printed) ---
  const blockTop = y;
  const midX = M + 284;
  p.line(M, blockTop, RIGHT, blockTop, 0.9);
  p.line(midX, blockTop, midX, blockTop + blockH, 0.7);

  // Left: To, M/s. name and address on the form's ruled writing lines.
  p.text("To,", M + 4, blockTop + 4, { size: 10 });
  p.text("M/s.", M + 4, blockTop + 22, { size: 10 });
  const nameLines = p.wrap(bill.companyName, midX - M - 44, 10.5, true);
  nameLines.slice(0, 1).forEach((line) => {
    p.text(line, M + 34, blockTop + 22, { size: 10.5, bold: true });
  });
  const addressLines = bill.address
    .split("\n")
    .flatMap((part) => p.wrap(part, midX - M - 12, 10))
    .slice(0, 2);
  addressLines.forEach((line, i) => {
    p.text(line, M + 6, blockTop + 40 + i * 15, { size: 10 });
  });
  for (let r = 0; r < 3; r++) {
    p.line(M + 2, blockTop + 34 + r * 17, midX - 4, blockTop + 34 + r * 17, 0.5);
  }
  // GSTIN / Code / PAN box — its top rule aligns with the Terms rule
  // on the right, as on the printed form.
  p.line(M, blockTop + 78, midX, blockTop + 78, 0.7);
  p.text(`GSTIN NO.: ${bill.gstin}`, M + 4, blockTop + 83, { size: 10 });
  p.text(`Code No.: ${bill.codeNo}`, M + 164, blockTop + 83, { size: 10 });
  p.text(`PAN NO.: ${bill.panNo}`, M + 4, blockTop + 98, { size: 10 });

  // Right: invoice / challan / PO rows, then Terms & Delivery.
  const rx = midX + 6;
  const dateX = RIGHT - 4;
  p.text(`Invoice No. ${bill.invoiceNo}`, rx, blockTop + 5, { size: 10.5 });
  p.text(`Date : ${formatBillDate(bill.invoiceDate)}`, dateX, blockTop + 5, { size: 10.5, align: "right" });
  p.text(`Challan No.: ${bill.challanNo}`, rx, blockTop + 29, { size: 10.5 });
  p.text(`Date : ${formatBillDate(bill.challanDate)}`, dateX, blockTop + 29, { size: 10.5, align: "right" });
  p.text(`P.O.No.: ${bill.poNo}`, rx, blockTop + 53, { size: 10.5 });
  p.text(`Date : ${formatBillDate(bill.poDate)}`, dateX, blockTop + 53, { size: 10.5, align: "right" });
  p.line(midX, blockTop + 78, RIGHT, blockTop + 78, 0.7);
  p.text("Terms & Delivery :", rx, blockTop + 82, { size: 8.5, bold: true });
  termLines.forEach((line, i) => {
    p.text(line, rx, blockTop + 93 + i * 9, { size: 7 });
  });

  return blockTop + blockH;
}

/** Slim header for continuation pages of a long bill. Returns the table header top. */
function drawContinuationHeader(p: PdfPage, settings: PdfSettings, bill: PdfBill): number {
  const cx = PAGE_W / 2;
  p.text(settings.companyName, cx, M + 3, { size: 15, bold: true, align: "center" });
  p.text(
    `GST - INVOICE - Bill No. ${bill.invoiceNo} - ${bill.companyName} (continued)`,
    cx,
    M + 22,
    { size: 9, align: "center" },
  );
  return M + 40;
}

/** The goods table header row (repeated on every page). */
function drawTableHeader(p: PdfPage, headerTop: number, parts = false) {
  p.line(M, headerTop, RIGHT, headerTop, 0.9);
  p.line(M, headerTop + TABLE_HEADER_H, RIGHT, headerTop + TABLE_HEADER_H, 0.7);
  if (parts) {
    p.text("Sr. No.", COLP.sr + (COLP.desc - COLP.sr) / 2, headerTop + 8, { size: 10, bold: true, align: "center" });
    p.text("Description of Goods", COLP.desc + 8, headerTop + 8, { size: 10.5, bold: true });
    p.text("HSN Code", (COLP.hsn + COLP.qty) / 2, headerTop + 8, { size: 10, bold: true, align: "center" });
    p.text("QTY. (Nos.)", (COLP.qty + COLP.rate) / 2, headerTop + 8, { size: 10, bold: true, align: "center" });
    p.text("RATE", (COLP.rate + COLP.amt) / 2, headerTop + 8, { size: 10.5, bold: true, align: "center" });
    p.text("AMOUNT", (COLP.amt + COLP.end) / 2, headerTop + 2, { size: 10, bold: true, align: "center" });
    p.text("RS.", COLP.amt + 4, headerTop + 14, { size: 9.5, bold: true });
    return;
  }
  p.text("Sr.", COL.sr + (COL.desc - COL.sr) / 2, headerTop + 3, { size: 9, bold: true, align: "center" });
  p.text("No.", COL.sr + (COL.desc - COL.sr) / 2, headerTop + 14, { size: 9, bold: true, align: "center" });
  p.text("Description of Goods", (COL.desc + COL.hsn) / 2, headerTop + 8, { size: 10.5, bold: true, align: "center" });
  p.text("HSN Code", (COL.hsn + COL.qty) / 2, headerTop + 8, { size: 10, bold: true, align: "center" });
  p.text("QTY.", (COL.qty + COL.rate) / 2, headerTop + 3, { size: 9.5, bold: true, align: "center" });
  p.text("(Nos.)", (COL.qty + COL.rate) / 2, headerTop + 14, { size: 9.5, bold: true, align: "center" });
  p.text("RATE", (COL.rate + COL.rs) / 2, headerTop + 8, { size: 10.5, bold: true, align: "center" });
  p.text("AMOUNT", (COL.rs + COL.end) / 2, headerTop + 2, { size: 10, bold: true, align: "center" });
  p.text("RS.", (COL.rs + COL.ps) / 2, headerTop + 14, { size: 9.5, bold: true, align: "center" });
  p.text("PS.", (COL.ps + COL.end) / 2, headerTop + 14, { size: 9.5, bold: true, align: "center" });
}

function drawTotals(
  p: PdfPage,
  totalsTop: number,
  bill: PdfBill,
  totals: BillTotals,
) {
  const labelX = COL.qty + 6;
  const half = Math.floor(bill.gstRateBps / 2);
  const rows: { label: string; pct: string; paise: number | null; bold?: boolean }[] = [
    { label: "SUB TOTAL", pct: "", paise: totals.subTotalPaise },
    {
      label: "Add CGST",
      pct: bill.state === "MH" ? `${bpsToPercentLabel(half)} %` : "",
      paise: bill.state === "MH" ? totals.cgstPaise : null,
    },
    {
      label: "Add SGST",
      pct: bill.state === "MH" ? `${bpsToPercentLabel(bill.gstRateBps - half)} %` : "",
      paise: bill.state === "MH" ? totals.sgstPaise : null,
    },
    {
      label: "Add IGST",
      pct: bill.state === "OTHER" ? `${bpsToPercentLabel(bill.gstRateBps)} %` : "",
      paise: bill.state === "OTHER" ? totals.igstPaise : null,
    },
    { label: "Tax Amount GST", pct: "", paise: totals.taxPaise },
    {
      label: "Forwarding Charges",
      pct: "",
      paise: totals.forwardingPaise > 0 ? totals.forwardingPaise : null,
    },
    { label: "GRAND TOTAL", pct: "", paise: totals.grandTotalPaise, bold: true },
  ];
  if (bill.billType === "PARTS") {
    // Bill 70 totals block: labels in the QTY+RATE span, amounts as
    // plain sheet decimals in the single AMOUNT column, bank block
    // beside the first two rows, no Rs-in-Words.
    rows.forEach((row, i) => {
      const ry = totalsTop + i * TOTAL_ROW_H;
      p.line(COLP.qty, ry, RIGHT, ry, 0.7);
      if (row.pct || row.paise !== null || row.label === "Forwarding Charges") {
        const label = row.pct ? `${row.label} ${row.pct.replace(" %", "%")}` : row.label;
        p.text(label, COLP.qty + 6, ry + 4, { size: 10.5, bold: true });
      }
      if (row.paise !== null) {
        p.text(paiseToSheet(row.paise), RIGHT - 3, ry + 4, {
          size: 10.5,
          bold: row.bold,
          align: "right",
        });
      } else if (row.label === "Forwarding Charges") {
        p.text("-", RIGHT - 3, ry + 4, { size: 10.5, align: "right" });
      }
    });
    const totalsBottomP = totalsTop + TOTALS_H;
    [COLP.qty, COLP.amt].forEach((x) => p.line(x, totalsTop, x, totalsBottomP, 0.7));
    PARTS_BANK_LINES.forEach((line, i) => {
      p.text(line, M + 4, totalsTop + 3 + i * 11.5, { size: 8.5 });
    });
    [COLP.desc, COLP.hsn].forEach((x) =>
      p.line(x, totalsTop, x, totalsTop + 2 * TOTAL_ROW_H, 0.7),
    );
    p.line(M, totalsTop + 2 * TOTAL_ROW_H, COLP.qty, totalsTop + 2 * TOTAL_ROW_H, 0.7);
    p.line(M, totalsBottomP, RIGHT, totalsBottomP, 0.9);
    return;
  }
  rows.forEach((row, i) => {
    const ry = totalsTop + i * TOTAL_ROW_H;
    p.line(COL.qty, ry, RIGHT, ry, 0.7);
    p.text(row.label, labelX, ry + 4, { size: 10.5, bold: true });
    if (row.pct) p.text(row.pct, COL.rs - 8, ry + 4, { size: 10.5, bold: true, align: "right" });
    if (row.paise !== null) rsPs(p, row.paise, ry + 4, row.bold);
    if (i === 4) {
      // Rs. in Words fills the left columns beside the last three rows.
      const words = amountInWords(totals.grandTotalPaise);
      const wordLines = p.wrap(words, COL.qty - M - 76, 10.5);
      p.text("Rs.in Words :", M + 5, ry + 4, { size: 10.5 });
      wordLines.slice(0, 4).forEach((line, li) => {
        p.text(line, M + 72, ry + 4 + li * 13, { size: 10.5 });
      });
    }
  });
  const totalsBottom = totalsTop + TOTALS_H;
  [COL.qty, COL.rs, COL.ps].forEach((x) => p.line(x, totalsTop, x, totalsBottom, 0.7));
  // The Description and HSN column rules run down beside the first four
  // totals rows, as on the printed form.
  [COL.desc, COL.hsn].forEach((x) =>
    p.line(x, totalsTop, x, totalsTop + 4 * TOTAL_ROW_H, 0.7),
  );
  p.line(M, totalsBottom, RIGHT, totalsBottom, 0.9);
}

function drawFooter(
  p: PdfPage,
  footTop: number,
  settings: PdfSettings,
  declLines: string[],
) {
  declLines.forEach((line, i) => {
    p.text(line, M + 4, footTop + 5 + i * 8.6, { size: 6.6 });
  });
  p.line(COL.qty, footTop, COL.qty, BOTTOM, 0.7);
  p.text(`For ${settings.companyName}`, (COL.qty + RIGHT) / 2, footTop + 6, {
    size: 11,
    bold: true,
    align: "center",
  });
  p.text("Proprietor", RIGHT - 62, BOTTOM - 18, { size: 10.5, align: "center" });
}

export function buildBillPdf(settings: PdfSettings, bill: PdfBill, totals: BillTotals): Blob {
  const probe = new PdfPage();
  const parts = bill.billType === "PARTS";

  // Measure the variable-height blocks first, so nothing is ever drawn
  // into space reserved for something else.
  const termLines = settings.terms
    .split("\n")
    .flatMap((t) => probe.wrap(t, RIGHT - (M + 284) - 10, 7))
    .slice(0, 8);
  const blockH = Math.max(118, 100 + termLines.length * 9);
  const declLines = probe.wrap(settings.declaration, COL.qty - M - 10, 6.6).slice(0, 34);
  const footH = Math.max(112, declLines.length * 8.6 + 16);
  const footTop = BOTTOM - footH;
  const totalsTop = footTop - TOTALS_H;

  const itemsTopFirst = M + 115 + blockH + TABLE_HEADER_H;
  const itemsTopCont = M + 40 + TABLE_HEADER_H;

  // Row heights: a packing size label is always one line (the classic
  // ITEM_ROW_H, unchanged), but a long PARTS description wraps inside
  // the Description column and its row grows to fit every wrapped line.
  const descLines = totals.lines.map((line) =>
    probe.wrap(
      itemLabel(line.item),
      (parts ? COLP.hsn - COLP.desc : COL.hsn - COL.desc) - 14,
      10.5,
    ),
  );
  const rowHeights = descLines.map((ls) =>
    ls.length <= 1 ? ITEM_ROW_H : ls.length * 12.5 + 7,
  );
  const heightOf = (from: number, count: number) =>
    rowHeights.slice(from, from + count).reduce((sum, h) => sum + h, 0);

  const capFirstFull = BOTTOM - itemsTopFirst - 12;
  const capFirstLast = totalsTop - itemsTopFirst - 12;
  const capContFull = BOTTOM - itemsTopCont - 12;
  const capContLast = totalsTop - itemsTopCont - 12;

  // Split the item lines into pages by height. A page that carries the
  // totals has a smaller capacity; if the leftover lines would not fit
  // beside the totals, lines move to the totals page instead of
  // overflowing.
  const counts: number[] = [];
  const totalLines = totals.lines.length;
  if (totalLines === 0) {
    counts.push(0);
  } else {
    let idx = 0;
    let first = true;
    while (idx < totalLines) {
      const capFull = first ? capFirstFull : capContFull;
      const capLast = first ? capFirstLast : capContLast;
      const remaining = totalLines - idx;
      if (heightOf(idx, remaining) <= capLast) {
        counts.push(remaining);
        idx = totalLines;
      } else {
        let take = 0;
        let h = 0;
        while (
          take < remaining - 1 &&
          h + (rowHeights[idx + take] ?? ITEM_ROW_H) <= capFull
        ) {
          h += rowHeights[idx + take] ?? ITEM_ROW_H;
          take++;
        }
        if (take === 0) take = 1;
        counts.push(take);
        idx += take;
      }
      first = false;
    }
  }
  const pageCount = counts.length;

  const pages: PdfPage[] = [];
  let startIndex = 0;
  counts.forEach((count, pageIdx) => {
    const p = new PdfPage();
    const isFirst = pageIdx === 0;
    const isLast = pageIdx === pageCount - 1;

    // Outer border on every page.
    p.rect(M, M, CONTENT_W, BOTTOM - M, 1.4);

    const headerTop = isFirst
      ? drawMainHeader(p, settings, bill, termLines, blockH) 
      : drawContinuationHeader(p, settings, bill);
    const itemsTop = headerTop + TABLE_HEADER_H;
    const regionBottom = isLast ? totalsTop : BOTTOM;

    drawTableHeader(p, headerTop, parts);
    (parts ? COLP_EDGES : COL_EDGES).forEach((x) => p.line(x, headerTop, x, regionBottom, 0.7));

    let rowY = itemsTop;
    for (let j = 0; j < count; j++) {
      const line = totals.lines[startIndex + j];
      if (!line) break;
      const ry = rowY + 6;
      const sr = startIndex + j + 1;
      const lines = descLines[startIndex + j] ?? [];
      const rowH = rowHeights[startIndex + j] ?? ITEM_ROW_H;
      if (parts) {
        // Bill 70 sheet style: Sr. and HSN sit on the description's
        // last line, numbers on its first line, a rule under the row.
        const lastY = ry + (lines.length - 1) * 12.5;
        p.text(String(sr), COLP.desc - 4, lastY, { size: 10.5, align: "right" });
        lines.forEach((dl, li) => {
          p.text(dl, COLP.desc + 8, ry + li * 12.5, { size: 10.5 });
        });
        p.text(line.item.hsn, (COLP.hsn + COLP.qty) / 2, lastY, { size: 10.5, align: "center" });
        p.text(String(line.item.qty), COLP.rate - 4, ry, { size: 10.5, align: "right" });
        p.text(paiseToSheet(line.item.ratePaise), COLP.amt - 4, ry, { size: 10.5, align: "right" });
        p.text(paiseToSheet(line.amountPaise), COLP.end - 3, ry, { size: 10.5, align: "right" });
        if (rowY + rowH < regionBottom) p.line(M, rowY + rowH, RIGHT, rowY + rowH, 0.5);
      } else {
        p.text(String(sr), COL.sr + (COL.desc - COL.sr) / 2, ry, { size: 10.5, align: "center" });
        lines.forEach((dl, li) => {
          p.text(dl, COL.desc + 8, ry + li * 12.5, { size: 10.5 });
        });
        p.text(line.item.hsn, (COL.hsn + COL.qty) / 2, ry, { size: 10.5, align: "center" });
        p.text(String(line.item.qty), COL.rate - 4, ry, { size: 10.5, align: "right" });
        const rate = splitPaise(line.item.ratePaise);
        p.text(
          rate.ps > 0 ? `${rate.rs}.${String(rate.ps).padStart(2, "0")}` : String(rate.rs),
          COL.rs - 4,
          ry,
          { size: 10.5, align: "right" },
        );
        rsPs(p, line.amountPaise, ry);
      }
      rowY += rowH;
    }
    startIndex += count;

    if (isLast) {
      drawTotals(p, totalsTop, bill, totals);
      drawFooter(p, footTop, settings, declLines);
    }
    if (pageCount > 1) {
      p.text(`Page ${pageIdx + 1} of ${pageCount}`, PAGE_W / 2, BOTTOM + 10, {
        size: 8,
        align: "center",
      });
    }
    pages.push(p);
  });

  // Assemble the PDF: 1 catalog, 2 page tree, 3/4 fonts, then a page
  // object + content object per page.
  const kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ");
  const objects: string[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>",
  ];
  pages.forEach((p, i) => {
    const contentObj = 6 + i * 2;
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObj} 0 R >>`,
    );
    const content = p.ops.join("\n");
    objects.push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  });

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) {
    pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return new Blob([pdf], { type: "application/pdf" });
}

export function billPdfFileName(invoiceNo: number): string {
  return `Mauli-Packaging-Bill-${invoiceNo}.pdf`;
}
