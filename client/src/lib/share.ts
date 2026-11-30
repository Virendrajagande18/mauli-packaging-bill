// Download / Print / WhatsApp share for a bill, all from the same vector PDF.
//
// Why so many layers: this app runs inside other apps' webviews (and
// browsers) where each single trick is blocked somewhere —
//   * <a download> on a blob URL silently does nothing in some webviews;
//   * window.open() after an await is popup-blocked in others;
//   * navigator.share exists but rejects in a few.
// So every button tries its paths in order and ALWAYS reports an outcome
// the screen can show. Nothing here throws to the caller.

import { buildBillPdf, billPdfFileName, type PdfBill, type PdfSettings } from "./pdf";
import {
  bpsToPercentLabel,
  formatBillDate,
  paiseToDisplay,
  sizeLabel,
  type BillTotals,
} from "./money";
import { withTimeout } from "./timeout";

function isIOS(): boolean {
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

type ShareCapableNavigator = {
  canShare?: (data: { files: File[] }) => boolean;
  share?: (data: { files?: File[]; title?: string; text?: string }) => Promise<void>;
};

function shareNav(): ShareCapableNavigator {
  return navigator as unknown as ShareCapableNavigator;
}

function canShareFile(file: File): boolean {
  const nav = shareNav();
  try {
    return Boolean(nav.canShare && nav.share && nav.canShare({ files: [file] }));
  } catch {
    return false;
  }
}

/** Whether a real file-share attempt is worth making. canShare() is only
    a hint: some webviews report false for files yet share them fine, so
    whenever navigator.share exists we make one real attempt (shareFile
    catches every failure) before falling back to save + open-chat. */
function mayShareFile(file: File): boolean {
  return canShareFile(file) || Boolean(shareNav().share);
}

async function shareFile(file: File, title: string): Promise<"shared" | "cancelled" | "failed"> {
  const nav = shareNav();
  if (!nav.share) return "failed";
  try {
    // A share sheet normally settles when the user picks an app or closes
    // it, but some webviews drop the promise and it never settles — the
    // 120s cap makes the caller fall through to a path that works instead
    // of leaving the button on "Working…" forever.
    await withTimeout(() => nav.share!({ files: [file], title }), 120_000);
    return "shared";
  } catch (e) {
    // AbortError = the user closed the share sheet themselves.
    if (e instanceof DOMException && e.name === "AbortError") return "cancelled";
    return "failed";
  }
}

/** Open an external URL through a real anchor click — window.open() is
    popup-blocked in several webviews, an anchor click is not. */
function openExternal(url: string): boolean {
  try {
    const a = document.createElement("a");
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    document.body.appendChild(a);
    a.click();
    a.remove();
    return true;
  } catch {
    return false;
  }
}

/** Open a blob (the bill PDF) in a new tab — the browser's PDF viewer has
    its own Print and Download buttons. Returns false when blocked. */
function openBlobInNewTab(blob: Blob): boolean {
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
  } catch {
    return false;
  }
}

function isMobile(): boolean {
  return /android|iphone|ipad|ipod/i.test(navigator.userAgent);
}

function anchorDownload(blob: Blob, fileName: string): boolean {
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// On-device Bills folder (File System Access API, Chromium browsers).
// The user picks a folder once; the handle is kept in IndexedDB, and every
// later download writes straight into "<picked>/Mauli Packaging/Bills/"
// without asking again. Browsers without the API report "unavailable" and
// the caller falls back to the share sheet / normal download.
// ---------------------------------------------------------------------------

interface DirHandle {
  name: string;
  getDirectoryHandle(
    name: string,
    opts?: { create?: boolean },
  ): Promise<DirHandle>;
  getFileHandle(
    name: string,
    opts?: { create?: boolean },
  ): Promise<{
    createWritable(): Promise<{
      write(data: Blob): Promise<void>;
      close(): Promise<void>;
    }>;
  }>;
  queryPermission?(opts: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission?(opts: { mode: "readwrite" }): Promise<PermissionState>;
}

type DirPickerWindow = Window & {
  showDirectoryPicker?: (opts?: { mode?: string }) => Promise<DirHandle>;
};

const IDB_NAME = "mauli-packaging-bill";
const IDB_STORE = "handles";
const IDB_KEY = "billsFolderParent";

function idbOpen(): Promise<IDBDatabase | null> {
  const opening = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_STORE)) {
          req.result.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  // A blocked IndexedDB open (another tab holding an old version) never
  // fires success or error — cap it so a download can never hang on it.
  return withTimeout(() => opening, 4_000).catch(() => null);
}

async function idbGetHandle(): Promise<DirHandle | null> {
  const db = await idbOpen();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction(IDB_STORE, "readonly").objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => resolve((req.result as DirHandle | undefined) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbSetHandle(handle: DirHandle | null): Promise<void> {
  const db = await idbOpen();
  if (!db) return;
  try {
    const store = db.transaction(IDB_STORE, "readwrite").objectStore(IDB_STORE);
    if (handle) store.put(handle, IDB_KEY);
    else store.delete(IDB_KEY);
  } catch {
    // Remembering the folder is best-effort; the download still happened.
  }
}

type FolderSaveOutcome = "saved" | "unavailable";

/**
 * Write into the remembered Bills folder. Only the remembered handle is
 * used here — the folder PICKER is never opened from a download, because
 * a native picker dialog that nobody answers would leave the download
 * hanging forever (the original "stuck" complaint). Picking happens only
 * from the explicit "Choose a Bills folder" button (chooseBillsFolder).
 */
async function saveToRememberedFolder(blob: Blob, fileName: string): Promise<FolderSaveOutcome> {
  const parent = await idbGetHandle();
  if (!parent) return "unavailable";
  try {
    if (parent.queryPermission && parent.requestPermission) {
      let perm = await parent.queryPermission({ mode: "readwrite" });
      if (perm !== "granted") perm = await parent.requestPermission({ mode: "readwrite" });
      if (perm !== "granted") return "unavailable";
    }
    const mauli = await parent.getDirectoryHandle("Mauli Packaging", { create: true });
    const billsDir = await mauli.getDirectoryHandle("Bills", { create: true });
    const fileHandle = await billsDir.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(blob);
    await writable.close();
    return "saved";
  } catch {
    // A remembered folder can go stale (moved/deleted, permission reset).
    // Forget it so the user can choose again, and let the caller fall
    // back to a path that works right now.
    await idbSetHandle(null);
    return "unavailable";
  }
}

export type ChooseFolderOutcome = "chosen" | "cancelled" | "unavailable";

/** Opens the system folder picker once and remembers the chosen folder.
    The "Mauli Packaging/Bills" folders are created inside it right away,
    and every later download writes into them without asking again. */
export async function chooseBillsFolder(): Promise<{
  outcome: ChooseFolderOutcome;
  parentName: string;
}> {
  const picker = (window as DirPickerWindow).showDirectoryPicker;
  if (typeof picker !== "function") return { outcome: "unavailable", parentName: "" };
  try {
    const parent = await picker.call(window, { mode: "readwrite" });
    await idbSetHandle(parent);
    const mauli = await parent.getDirectoryHandle("Mauli Packaging", { create: true });
    await mauli.getDirectoryHandle("Bills", { create: true });
    return { outcome: "chosen", parentName: parent.name };
  } catch (e) {
    return {
      outcome: e instanceof DOMException && e.name === "AbortError" ? "cancelled" : "unavailable",
      parentName: "",
    };
  }
}

/** Whether this browser can save into a chosen folder at all, and the
    name of the remembered parent folder (null = not chosen yet). */
export async function billsFolderState(): Promise<{
  pickerAvailable: boolean;
  parentName: string | null;
}> {
  const pickerAvailable =
    typeof (window as DirPickerWindow).showDirectoryPicker === "function";
  if (!pickerAvailable) return { pickerAvailable: false, parentName: null };
  const parent = await idbGetHandle();
  return { pickerAvailable: true, parentName: parent?.name ?? null };
}

// ---------------------------------------------------------------------------
// The three bill actions
// ---------------------------------------------------------------------------

/**
 * Build the bill PDF, retrying once if the first attempt fails — a tap
 * must never end in a silent "nothing happened" just because the PDF
 * was not ready. Returns null only when both attempts failed.
 */
function buildPdfWithRetry(
  settings: PdfSettings,
  bill: PdfBill,
  totals: BillTotals,
): { blob: Blob; fileName: string } | null {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      return {
        blob: buildBillPdf(settings, bill, totals),
        fileName: billPdfFileName(bill.invoiceNo),
      };
    } catch {
      // fall through to the one retry
    }
  }
  return null;
}

export type DownloadOutcome = "folder" | "shared" | "downloaded" | "cancelled" | "failed";

export async function downloadBillPdf(
  settings: PdfSettings,
  bill: PdfBill,
  totals: BillTotals,
): Promise<DownloadOutcome> {
  const built = buildPdfWithRetry(settings, bill, totals);
  if (!built) return "failed";
  const { blob, fileName } = built;

  // 1) Straight into the remembered on-device Bills folder, when one has
  //    been chosen (see chooseBillsFolder). One tap, no dialog at all.
  const folderOutcome = await saveToRememberedFolder(blob, fileName);
  if (folderOutcome === "saved") return "folder";

  // 2) Direct browser download — one tap, the file lands in the phone's
  //    Downloads with its proper name. No share sheet, no viewer first.
  if (anchorDownload(blob, fileName)) return "downloaded";

  // 3) Last resort (webviews where a download click does nothing): the
  //    share sheet with the PDF file, where "Save to Files" keeps it.
  const file = new File([blob], fileName, { type: "application/pdf" });
  if (mayShareFile(file)) {
    const shared = await shareFile(file, `Bill No. ${bill.invoiceNo}`);
    if (shared !== "failed") return shared;
  }

  return "failed";
}

export type ShareOutcome =
  | "whatsapp"
  | "whatsapp-download"
  | "shared"
  | "picker"
  | "cancelled"
  | "failed";

/** Indian mobile number -> wa.me digits with country code, or "" when the
    saved phone cannot open a direct chat. */
export function whatsappDigits(phone: string): string {
  let digits = phone.replace(/\D/g, "");
  if (digits.startsWith("0")) digits = digits.slice(1);
  if (digits.length === 10) digits = `91${digits}`;
  return digits.length >= 11 ? digits : "";
}

/**
 * The bill itself as a plain chat message — the same numbers as the PDF.
 * Used when this phone cannot attach the PDF file through the share
 * sheet (the usual case inside an app webview): the chat then opens with
 * the full bill details already typed in, so the customer receives the
 * bill, never an empty chat. Amounts come from the saved bill's totals,
 * exactly as printed — nothing is recomputed or guessed here.
 */
export function billChatText(
  settings: PdfSettings,
  bill: PdfBill,
  totals: BillTotals,
  fileName: string,
  savedNote: string,
): string {
  const lines: string[] = [
    `${settings.companyName} — GST Invoice`,
    `Bill No. ${bill.invoiceNo} · Date: ${formatBillDate(bill.invoiceDate)}`,
    `To: ${bill.companyName}`,
  ];
  if (bill.challanNo) lines.push(`Challan No. ${bill.challanNo}`);
  if (bill.poNo) lines.push(`P.O. No. ${bill.poNo}`);
  lines.push("");
  // Long bills: a wa.me link carries the text in the URL, so keep the
  // whole message within a safe length — list as many items as fit and
  // say plainly that the rest are in the PDF. Totals are always complete.
  const itemLines = totals.lines.map(({ item, amountPaise }, i) => {
    const desc = item.desc.trim();
    const name = desc
      ? desc
      : `Wooden Packing Case${sizeLabel(item) ? ` ${sizeLabel(item)}` : ""}`;
    return `${i + 1}. ${name} — ${item.qty} Nos. × ₹${paiseToDisplay(item.ratePaise)} = ₹${paiseToDisplay(amountPaise)}`;
  });
  const MAX_TEXT = 3000;
  let shown = itemLines.length;
  while (shown > 0 && [...lines, ...itemLines.slice(0, shown)].join("\n").length > MAX_TEXT) {
    shown--;
  }
  lines.push(...itemLines.slice(0, shown));
  if (shown < itemLines.length) {
    lines.push(`…and ${itemLines.length - shown} more item(s) — full bill is in the PDF.`);
  }
  lines.push("");
  lines.push(`Sub Total: ₹${paiseToDisplay(totals.subTotalPaise)}`);
  if (bill.state === "OTHER") {
    lines.push(
      `IGST ${bpsToPercentLabel(bill.gstRateBps)}%: ₹${paiseToDisplay(totals.igstPaise)}`,
    );
  } else {
    const half = bpsToPercentLabel(Math.round(bill.gstRateBps / 2));
    lines.push(`CGST ${half}%: ₹${paiseToDisplay(totals.cgstPaise)}`);
    lines.push(`SGST ${half}%: ₹${paiseToDisplay(totals.sgstPaise)}`);
  }
  if (totals.forwardingPaise > 0) {
    lines.push(`Forwarding Charges: ₹${paiseToDisplay(totals.forwardingPaise)}`);
  }
  lines.push(`Grand Total: ₹${paiseToDisplay(totals.grandTotalPaise)}`);
  lines.push("");
  lines.push(`Bill PDF: ${fileName} — ${savedNote}`);
  return lines.join("\n");
}

export async function shareBillPdf(
  settings: PdfSettings,
  bill: PdfBill,
  totals: BillTotals,
): Promise<ShareOutcome> {
  // The user wants the bill PDF itself sent on WhatsApp. Strongest path
  // first, then a fallback that still delivers the bill — never an empty
  // chat, never a silent failure:
  //
  // 1) System share sheet with the PDF file attached: the user taps
  //    WhatsApp and the company, and the PDF is right there in the chat,
  //    ready to send. This is the only way any web page can attach a
  //    file to WhatsApp, and it works in Chrome and Safari.
  // 2) Inside an app webview the share sheet is often blocked. Then the
  //    PDF is saved on the phone FIRST (remembered Bills folder, else a
  //    download) and the company's own chat opens with the full bill
  //    details already typed in as the message — a wa.me link can carry
  //    text but never a file, so the text IS the bill, and the note on
  //    screen says exactly where the saved PDF is to attach it too.
  const built = buildPdfWithRetry(settings, bill, totals);
  if (!built) return "failed";
  const { blob, fileName } = built;

  const file = new File([blob], fileName, { type: "application/pdf" });
  if (mayShareFile(file)) {
    const shared = await shareFile(file, `Bill No. ${bill.invoiceNo}`);
    if (shared !== "failed") return shared;
    // Share sheet failed: fall through so the tap still delivers the bill.
  }

  // Fallback: save the PDF onto the phone, then open the chat with the
  // bill text in it. The chat is NEVER opened empty.
  const folderOutcome = await saveToRememberedFolder(blob, fileName);
  const savedWhere =
    folderOutcome === "saved"
      ? "saved on this phone in Mauli Packaging / Bills"
      : "downloaded on this phone (Downloads folder)";
  if (folderOutcome !== "saved") anchorDownload(blob, fileName);

  const digits = whatsappDigits(bill.phone);
  if (digits) {
    const text = billChatText(
      settings,
      bill,
      totals,
      fileName,
      `${savedWhere} — in this chat, tap + → Document and pick it to attach the PDF also.`,
    );
    const url = `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
    if (!openExternal(url)) return "failed";
    return folderOutcome === "saved" ? "whatsapp" : "whatsapp-download";
  }

  // No phone saved for this company: no chat can open, but the PDF is
  // saved on the phone (above) and the screen note says where it is and
  // what to do next.
  return "picker";
}

export type PrintOutcome = "printed" | "shared" | "opened" | "cancelled" | "failed";

/**
 * Print. On phones, window.print() silently does nothing inside most
 * app webviews — the old "Print does nothing" complaint — so the phone
 * path never relies on it: the bill PDF (the exact paper format, paged
 * by the PDF builder itself) goes to the share sheet, which has Print,
 * or opens in the PDF viewer, whose own Print prints it exactly.
 * Desktop browsers get the real print dialog over the on-screen paper
 * (print CSS in theme.css shows only the bill, one A4 page for a short
 * bill, clean extra pages for a long one, no blank page after it).
 */
export async function printBill(
  settings: PdfSettings,
  bill: PdfBill,
  totals: BillTotals,
): Promise<PrintOutcome> {
  if (!isMobile() && !isIOS()) {
    try {
      window.print();
      return "printed";
    } catch {
      // Fall through to the PDF paths below.
    }
  }

  const built = buildPdfWithRetry(settings, bill, totals);
  if (!built) return "failed";
  const { blob, fileName } = built;

  // 1) Share sheet with the PDF file — it includes Print on phones.
  const file = new File([blob], fileName, { type: "application/pdf" });
  if (mayShareFile(file)) {
    const shared = await shareFile(file, `Bill No. ${bill.invoiceNo}`);
    if (shared !== "failed") return shared;
  }

  // 2) Open the PDF itself — the viewer's Print button prints the exact
  //    paper bill.
  if (openBlobInNewTab(blob)) return "opened";

  // 3) Last resort: download the PDF so it can be printed from Files.
  return anchorDownload(blob, fileName) ? "shared" : "failed";
}
