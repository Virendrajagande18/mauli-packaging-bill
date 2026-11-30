// The bill form. Plain words, big inputs, one-tap suggestions:
//  - type a company name -> tap a saved company -> everything fills in
//  - type a size -> tap a saved size -> HSN and rate fill in
// Only the company name is required. Everything stays editable.

import { useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { actionFields } from "../fields";
import { api, type ApiResponse } from "../api";
import {
bpsToPercentLabel,
computeTotals,
paiseToDisplay,
parsePercentToBps,
parseRupeesToPaise,
PARTS_GST_BPS,
PARTS_HSN,
sizeLabel,
todayIso,
type BillItemInput,
type BillType,
} from "../lib/money";
import { ScaledBillPaper } from "./BillPaper";
import { SAVE_SLOW_MSG, withTimeout } from "../lib/timeout";

const FIELDS = actionFields<typeof Actions>();

type Company = ApiResponse<typeof api, "listCompanies">["companies"][number];
type SizeRow = ApiResponse<typeof api, "listSizes">["sizes"][number];
type PartRow = ApiResponse<typeof api, "listParts">["parts"][number];
type Settings = ApiResponse<typeof api, "getSettings">["settings"];
type SavedBill = ApiResponse<typeof api, "saveBill">["bill"];

export interface DraftItem {
  l: string;
  w: string;
  h: string;
  desc: string;
  hsn: string;
  qtyText: string;
  rateText: string;
}

export interface BillDraft {
  id?: number;
  billType: BillType;
  invoiceNo: number;
  invoiceDate: string;
  challanNo: string;
  challanDate: string;
  poNo: string;
  poDate: string;
  companyId: number | null;
  companyName: string;
  address: string;
  gstin: string;
  codeNo: string;
  panNo: string;
  phone: string;
  state: "MH" | "OTHER";
  gstRateBps: number;
  items: DraftItem[];
  forwardingText: string;
}

function rateTextOf(ratePaise: number): string {
  if (ratePaise <= 0) return "";
  return ratePaise % 100 === 0 ? String(ratePaise / 100) : (ratePaise / 100).toFixed(2);
}

export function emptyDraft(settings: Settings, company?: Company): BillDraft {
  return {
    // A new bill is the regular wooden packing bill unless the user
    // picks the Parts Bill type — the parts bill is the rare one.
    billType: "PACKING",
    invoiceNo: settings.nextInvoiceNo,
    invoiceDate: todayIso(),
    challanNo: "",
    challanDate: "",
    poNo: "",
    poDate: "",
    companyId: company?.id ?? null,
    companyName: company?.name ?? "",
    address: company?.address ?? "",
    gstin: company?.gstin ?? "",
    codeNo: company?.codeNo ?? "",
    panNo: company?.panNo ?? "",
    phone: company?.phone ?? "",
    state: company?.state ?? "MH",
    gstRateBps: company?.gstRateBps ?? settings.defaultGstRateBps,
    items: [{ l: "", w: "", h: "", desc: "", hsn: settings.defaultHsn, qtyText: "", rateText: "" }],
    forwardingText: "",
  };
}

export function draftFromBill(bill: SavedBill): BillDraft {
  return {
    id: bill.id,
    billType: bill.billType,
    invoiceNo: bill.invoiceNo,
    invoiceDate: bill.invoiceDate,
    challanNo: bill.challanNo,
    challanDate: bill.challanDate,
    poNo: bill.poNo,
    poDate: bill.poDate,
    companyId: bill.companyId,
    companyName: bill.companyName,
    address: bill.address,
    gstin: bill.gstin,
    codeNo: bill.codeNo,
    panNo: bill.panNo,
    phone: bill.phone,
    state: bill.state,
    gstRateBps: bill.gstRateBps,
    items:
      bill.items.length > 0
        ? bill.items.map((i) => ({
            l: i.l,
            w: i.w,
            h: i.h,
            desc: i.desc,
            hsn: i.hsn,
            qtyText: String(i.qty),
            rateText: rateTextOf(i.ratePaise),
          }))
        : [{ l: "", w: "", h: "", desc: "", hsn: "4415", qtyText: "", rateText: "" }],
    forwardingText:
      bill.forwardingPaise > 0
        ? bill.forwardingPaise % 100 === 0
          ? String(bill.forwardingPaise / 100)
          : (bill.forwardingPaise / 100).toFixed(2)
        : "",
  };
}

function draftItems(draft: BillDraft): BillItemInput[] {
  return draft.items.map((i) => ({
    l: i.l.trim(),
    w: i.w.trim(),
    h: i.h.trim(),
    desc: i.desc.trim(),
    hsn: i.hsn.trim(),
    qty: Math.max(0, Math.floor(Number(i.qtyText) || 0)),
    ratePaise: parseRupeesToPaise(i.rateText) ?? 0,
  }));
}

export const inputCls =
  "w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]";
export const labelCls = "mb-1 block text-sm font-medium text-[var(--dim)]";

export function Toggle<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
  ariaLabel: string;
}) {
  return (
    <div className="flex gap-2" role="group" aria-label={ariaLabel}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={`min-h-11 flex-1 rounded-lg border px-3 py-2 text-base font-medium ${
            value === o.value
              ? "border-[var(--accent)] bg-[var(--accent)] text-white"
              : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)]"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function BillEditor({
  initial,
  settings,
  companies,
  sizes,
  parts,
  onSaved,
  onCancel,
}: {
  initial: BillDraft;
  settings: Settings;
  companies: Company[];
  sizes: SizeRow[];
  parts: PartRow[];
  onSaved: (bill: SavedBill) => void;
  onCancel?: () => void;
}) {
  const [draft, setDraft] = useState<BillDraft>(initial);
  const [nameError, setNameError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [showNameList, setShowNameList] = useState(false);
  const [activeSizeRow, setActiveSizeRow] = useState<number | null>(null);
  const [activePartRow, setActivePartRow] = useState<number | null>(null);
  const [customGst, setCustomGst] = useState("");
  // Saved-descriptions manager (PARTS bills): add / edit / delete the
  // permanent descriptions themselves. Nothing is locked.
  const [partForm, setPartForm] = useState<{ id?: number; desc: string; hsn: string; rateText: string }>({
    desc: "",
    hsn: PARTS_HSN,
    rateText: "",
  });
  const [partFormError, setPartFormError] = useState("");
  const [confirmDeletePartId, setConfirmDeletePartId] = useState<number | null>(null);
  const queryClient = useQueryClient();
  const nameInputRef = useRef<HTMLInputElement>(null);
  // Hard lock against double-taps: set before the save starts, released
  // only when it fully settles, so one bill can never be saved twice.
  const saveLockRef = useRef(false);

  const set = (patch: Partial<BillDraft>) => setDraft((d) => ({ ...d, ...patch }));

  const items = useMemo(() => draftItems(draft), [draft]);
  const forwardingPaise = parseRupeesToPaise(draft.forwardingText) ?? 0;
  const totals = useMemo(
    () => computeTotals(items, draft.gstRateBps, draft.state, forwardingPaise),
    [items, draft.gstRateBps, draft.state, forwardingPaise],
  );

  const save = useMutation({
    // Hard 30s limit: a stalled save fails with a clear message and the
    // button works again — it never sits on "Saving…" forever.
    mutationFn: async () =>
      await withTimeout(
        () =>
          api.saveBill({
            id: draft.id,
            billType: draft.billType,
            invoiceNo: draft.invoiceNo,
            invoiceDate: draft.invoiceDate,
            challanNo: draft.challanNo.trim(),
            challanDate: draft.challanDate,
            poNo: draft.poNo.trim(),
            poDate: draft.poDate,
            companyId: draft.companyId,
            companyName: draft.companyName.trim(),
            address: draft.address.trim(),
            gstin: draft.gstin.trim(),
            codeNo: draft.codeNo.trim(),
            panNo: draft.panNo.trim(),
            phone: draft.phone.trim(),
            state: draft.state,
            gstRateBps: draft.gstRateBps,
            items,
            forwardingPaise,
          }),
        30_000,
        SAVE_SLOW_MSG,
      ),
    onSuccess: (data) => {
      // Refresh every list at once, so the saved bill is already in the
      // Bills list (and the company / sizes / money screens) immediately.
      queryClient.invalidateQueries();
      onSaved(data.bill);
    },
    onError: (error) => {
      setSaveError(error instanceof Error ? error.message : "Could not save. Please try again.");
    },
    onSettled: () => {
      saveLockRef.current = false;
    },
  });

  const trySave = () => {
    if (saveLockRef.current || save.isPending) return;
    if (!draft.companyName.trim()) {
      setNameError("Please type the company name.");
      nameInputRef.current?.focus();
      return;
    }
    setNameError("");
    setSaveError("");
    saveLockRef.current = true;
    save.mutate();
  };

  const nameMatches = useMemo(() => {
    const q = draft.companyName.trim().toLowerCase();
    const list = q
      ? companies.filter((c) => c.name.toLowerCase().includes(q))
      : companies;
    return list.slice(0, 6);
  }, [companies, draft.companyName]);

  const applyCompany = (c: Company) => {
    set({
      companyId: c.id,
      companyName: c.name,
      address: c.address,
      gstin: c.gstin,
      codeNo: c.codeNo,
      panNo: c.panNo,
      phone: c.phone,
      state: c.state,
      // The two bill types never mix: a Parts Bill keeps its 18% GST
      // even when the picked company's remembered rate is the packing
      // bill's 5% (and the user can still change it by hand after).
      gstRateBps: draft.billType === "PARTS" ? PARTS_GST_BPS : c.gstRateBps,
    });
    setShowNameList(false);
    setNameError("");
  };

  const sizeMatches = (row: DraftItem): SizeRow[] => {
    const l = row.l.trim();
    const w = row.w.trim();
    const h = row.h.trim();
    if (!l && !w && !h) return sizes.slice(0, 6);
    return sizes
      .filter(
        (s) =>
          (!l || s.l.startsWith(l)) && (!w || s.w.startsWith(w)) && (!h || s.h.startsWith(h)),
      )
      .slice(0, 6);
  };

  const applySize = (rowIdx: number, s: SizeRow) => {
    setDraft((d) => ({
      ...d,
      items: d.items.map((it, i) =>
        i === rowIdx
          ? {
              ...it,
              l: s.l,
              w: s.w,
              h: s.h,
              hsn: s.hsn,
              rateText:
                s.ratePaise > 0
                  ? s.ratePaise % 100 === 0
                    ? String(s.ratePaise / 100)
                    : (s.ratePaise / 100).toFixed(2)
                  : it.rateText,
            }
          : it,
      ),
    }));
    setActiveSizeRow(null);
  };

  const setItem = (idx: number, patch: Partial<DraftItem>) =>
    setDraft((d) => ({
      ...d,
      items: d.items.map((it, i) => (i === idx ? { ...it, ...patch } : it)),
    }));

  // Switching the bill type sets that type's defaults: Parts Bill =
  // GST 18% and HSN 39239090; Wooden Packing Bill = the normal GST and
  // HSN from Settings. An HSN the user typed themselves is kept.
  const setBillType = (t: BillType) => {
    setDraft((d) => ({
      ...d,
      billType: t,
      gstRateBps: t === "PARTS" ? PARTS_GST_BPS : settings.defaultGstRateBps,
      items: d.items.map((it) => ({
        ...it,
        hsn:
          it.hsn.trim() === "" || it.hsn === (t === "PARTS" ? settings.defaultHsn : PARTS_HSN)
            ? t === "PARTS"
              ? PARTS_HSN
              : settings.defaultHsn
            : it.hsn,
      })),
    }));
  };

  const partMatches = (row: DraftItem): PartRow[] => {
    const q = row.desc.trim().toLowerCase();
    const list = q
      ? parts.filter((p) => p.desc.toLowerCase().includes(q))
      : parts;
    return list.slice(0, 8);
  };

  const applyPart = (rowIdx: number, p: PartRow) => {
    setDraft((d) => ({
      ...d,
      items: d.items.map((it, i) =>
        i === rowIdx
          ? {
              ...it,
              desc: p.desc,
              hsn: p.hsn,
              rateText: p.ratePaise > 0 ? rateTextOf(p.ratePaise) : it.rateText,
            }
          : it,
      ),
    }));
    setActivePartRow(null);
  };

  const savePart = useMutation({
    mutationFn: async () =>
      await withTimeout(
        () =>
          api.savePart({
            id: partForm.id,
            desc: partForm.desc.trim(),
            hsn: partForm.hsn.trim() || PARTS_HSN,
            ratePaise: parseRupeesToPaise(partForm.rateText) ?? 0,
          }),
        30_000,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["parts"] });
      setPartForm({ desc: "", hsn: PARTS_HSN, rateText: "" });
      setPartFormError("");
    },
    onError: (error) => {
      setPartFormError(error instanceof Error ? error.message : "Could not save. Please try again.");
    },
  });

  const deletePart = useMutation({
    mutationFn: async (id: number) => await withTimeout(() => api.deletePart({ id }), 30_000),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["parts"] });
      setConfirmDeletePartId(null);
      setPartFormError("");
    },
    onError: (error) => {
      setConfirmDeletePartId(null);
      setPartFormError(error instanceof Error ? error.message : "Could not delete. Please try again.");
    },
  });

  const trySavePart = () => {
    if (savePart.isPending) return;
    if (!partForm.desc.trim()) {
      setPartFormError("Please type the description.");
      return;
    }
    setPartFormError("");
    savePart.mutate();
  };

  const isCustomGst = draft.gstRateBps !== 500 && draft.gstRateBps !== 1800;

  return (
    <div>
      {/* Bill type: the regular wooden packing bill is the default; the
          Parts Bill is picked only when needed. Both share one bill
          number sequence. */}
      <div className="mb-4">
        <span className={labelCls}>Bill type</span>
        <Toggle
          ariaLabel="Bill type"
          value={draft.billType}
          onChange={setBillType}
          options={[
            { value: "PACKING", label: "Wooden Packing Bill" },
            { value: "PARTS", label: "Parts Bill · GST 18%" },
          ]}
        />
        {draft.billType === "PARTS" && (
          <p className="mt-1 text-sm text-[var(--dim)]">
            Tap a saved description — HSN and rate fill in. Type only the quantity.
          </p>
        )}
      </div>

      {/* Bill number + date */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelCls} htmlFor="invoice-no">Bill No.</label>
          <input
            id="invoice-no"
            {...FIELDS.saveBill.invoiceNo}
            type="number"
            inputMode="numeric"
            className={inputCls}
            value={draft.invoiceNo || ""}
            onChange={(e) => set({ invoiceNo: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="invoice-date">Date</label>
          <input
            id="invoice-date"
            type="date"
            className={inputCls}
            value={draft.invoiceDate}
            onChange={(e) => set({ invoiceDate: e.target.value })}
          />
        </div>
      </div>

      {/* Company */}
      <div className="relative mt-4">
        <label className={labelCls} htmlFor="company-name">Company name *</label>
        <input
          id="company-name"
          ref={nameInputRef}
          {...FIELDS.saveBill.companyName}
          className={inputCls}
          placeholder="Type company name"
          autoComplete="off"
          value={draft.companyName}
          onFocus={() => setShowNameList(true)}
          onBlur={() => window.setTimeout(() => setShowNameList(false), 150)}
          onChange={(e) => {
            set({ companyName: e.target.value, companyId: null });
            setShowNameList(true);
            if (e.target.value.trim()) setNameError("");
          }}
        />
        {showNameList && nameMatches.length > 0 && (
          <ul className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)] shadow-lg">
            {nameMatches.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="flex min-h-11 w-full items-center justify-between px-3 py-2 text-left text-base text-[var(--text)] active:bg-[var(--bg)]"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applyCompany(c);
                  }}
                >
                  <span>{c.name}</span>
                  <span className="text-sm text-[var(--dim)]">
                    GST {bpsToPercentLabel(c.gstRateBps)}%
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {nameError && <p className="mt-1 text-sm font-medium text-red-600">{nameError}</p>}
      </div>

      <div className="mt-3">
        <label className={labelCls} htmlFor="company-address">Address</label>
        <textarea
          id="company-address"
          {...FIELDS.saveBill.address}
          className={inputCls}
          rows={2}
          placeholder="Full address"
          value={draft.address}
          onChange={(e) => set({ address: e.target.value })}
        />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3">
        <div>
          <label className={labelCls} htmlFor="company-gstin">GSTIN No.</label>
          <input
            id="company-gstin"
            {...FIELDS.saveBill.gstin}
            className={inputCls}
            autoComplete="off"
            value={draft.gstin}
            onChange={(e) => set({ gstin: e.target.value })}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="company-phone">Phone</label>
          <input
            id="company-phone"
            {...FIELDS.saveBill.phone}
            type="tel"
            className={inputCls}
            value={draft.phone}
            onChange={(e) => set({ phone: e.target.value })}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="company-code">Code No.</label>
          <input
            id="company-code"
            {...FIELDS.saveBill.codeNo}
            className={inputCls}
            value={draft.codeNo}
            onChange={(e) => set({ codeNo: e.target.value })}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="company-pan">PAN No.</label>
          <input
            id="company-pan"
            {...FIELDS.saveBill.panNo}
            className={inputCls}
            value={draft.panNo}
            onChange={(e) => set({ panNo: e.target.value })}
          />
        </div>
      </div>

      {/* State + GST */}
      <div className="mt-4">
        <span className={labelCls}>Company state</span>
        <Toggle
          ariaLabel="Company state"
          value={draft.state}
          onChange={(v) => set({ state: v })}
          options={[
            { value: "MH", label: "Maharashtra" },
            { value: "OTHER", label: "Other state" },
          ]}
        />
        <p className="mt-1 text-sm text-[var(--dim)]">
          {draft.state === "MH" ? "Bill will show CGST + SGST." : "Bill will show IGST."}
        </p>
      </div>

      <div className="mt-3">
        <span className={labelCls}>GST rate</span>
        <Toggle
          ariaLabel="GST rate"
          value={isCustomGst ? "CUSTOM" : String(draft.gstRateBps)}
          onChange={(v) => {
            if (v !== "CUSTOM") set({ gstRateBps: Number(v) });
          }}
          options={[
            { value: "500", label: "GST 5%" },
            { value: "1800", label: "GST 18%" },
            { value: "CUSTOM", label: "Other %" },
          ]}
        />
        {(isCustomGst || customGst) && (
          <div className="mt-2 flex items-center gap-2">
            <input
              aria-label="Custom GST percent"
              className={inputCls}
              inputMode="decimal"
              placeholder="e.g. 12"
              value={customGst || bpsToPercentLabel(draft.gstRateBps)}
              onChange={(e) => {
                setCustomGst(e.target.value);
                const bps = parsePercentToBps(e.target.value);
                if (bps !== null) set({ gstRateBps: bps });
              }}
            />
            <span className="text-base text-[var(--dim)]">%</span>
          </div>
        )}
      </div>

      {/* Challan / PO (optional) */}
      <details className="mt-4">
        <summary className="min-h-11 cursor-pointer py-2 text-base font-medium text-[var(--accent)]">
          Challan No. / P.O. No. (if any)
        </summary>
        <div className="grid grid-cols-2 gap-3 pt-1">
          <div>
            <label className={labelCls} htmlFor="challan-no">Challan No.</label>
            <input
              id="challan-no"
              {...FIELDS.saveBill.challanNo}
              className={inputCls}
              value={draft.challanNo}
              onChange={(e) => set({ challanNo: e.target.value })}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="challan-date">Challan date</label>
            <input
              id="challan-date"
              type="date"
              className={inputCls}
              value={draft.challanDate}
              onChange={(e) => set({ challanDate: e.target.value })}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="po-no">P.O. No.</label>
            <input
              id="po-no"
              {...FIELDS.saveBill.poNo}
              className={inputCls}
              value={draft.poNo}
              onChange={(e) => set({ poNo: e.target.value })}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="po-date">P.O. date</label>
            <input
              id="po-date"
              type="date"
              className={inputCls}
              value={draft.poDate}
              onChange={(e) => set({ poDate: e.target.value })}
            />
          </div>
        </div>
      </details>

      {/* Items */}
      <h2 className="mt-5 text-lg font-semibold text-[var(--text)]">Items</h2>
      <div className="mt-2 space-y-4">
        {draft.items.map((item, idx) => {
          const qty = Math.max(0, Math.floor(Number(item.qtyText) || 0));
          const ratePaise = parseRupeesToPaise(item.rateText) ?? 0;
          const amount = qty * ratePaise;
          const matches = activeSizeRow === idx ? sizeMatches(item) : [];
          const partMatchesForRow = activePartRow === idx ? partMatches(item) : [];
          return (
            <div key={idx} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
              <div className="flex items-center justify-between">
                <span className="text-base font-semibold text-[var(--text)]">Item {idx + 1}</span>
                {draft.items.length > 1 && (
                  <button
                    type="button"
                    aria-label={`Remove item ${idx + 1}`}
                    className="min-h-9 px-2 text-base font-medium text-red-600"
                    onClick={() =>
                      setDraft((d) => ({ ...d, items: d.items.filter((_, i) => i !== idx) }))
                    }
                  >
                    Remove
                  </button>
                )}
              </div>

              {draft.billType === "PARTS" ? (
                <div className="relative">
                  <label className={labelCls} htmlFor={`desc-${idx}`}>Description</label>
                  <input
                    id={`desc-${idx}`}
                    {...FIELDS.saveBill.items.desc}
                    className={inputCls}
                    placeholder="Tap a saved description, or type a new one"
                    autoComplete="off"
                    value={item.desc}
                    onFocus={() => setActivePartRow(idx)}
                    onBlur={() => window.setTimeout(() => setActivePartRow(null), 150)}
                    onChange={(e) => setItem(idx, { desc: e.target.value })}
                  />
                  {partMatchesForRow.length > 0 && (
                    <ul className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)] shadow-lg">
                      {partMatchesForRow.map((p) => (
                        <li key={p.id}>
                          <button
                            type="button"
                            className="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left text-base text-[var(--text)] active:bg-[var(--bg)]"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              applyPart(idx, p);
                            }}
                          >
                            <span>{p.desc}</span>
                            <span className="shrink-0 text-sm text-[var(--dim)]">
                              HSN {p.hsn} · ₹{paiseToDisplay(p.ratePaise)}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : (
                <>
              <span className={labelCls}>Size (Length x Width x Height)</span>
              <div className="relative">
                <div className="flex items-center gap-1.5">
                  <input
                    aria-label={`Item ${idx + 1} length`}
                    className={inputCls}
                    inputMode="numeric"
                    placeholder="1000"
                    value={item.l}
                    onFocus={() => setActiveSizeRow(idx)}
                    onBlur={() => window.setTimeout(() => setActiveSizeRow(null), 150)}
                    onChange={(e) => setItem(idx, { l: e.target.value })}
                  />
                  <span aria-hidden="true" className="text-[var(--dim)]">x</span>
                  <input
                    aria-label={`Item ${idx + 1} width`}
                    className={inputCls}
                    inputMode="numeric"
                    placeholder="1200"
                    value={item.w}
                    onFocus={() => setActiveSizeRow(idx)}
                    onBlur={() => window.setTimeout(() => setActiveSizeRow(null), 150)}
                    onChange={(e) => setItem(idx, { w: e.target.value })}
                  />
                  <span aria-hidden="true" className="text-[var(--dim)]">x</span>
                  <input
                    aria-label={`Item ${idx + 1} height`}
                    className={inputCls}
                    inputMode="numeric"
                    placeholder="150"
                    value={item.h}
                    onFocus={() => setActiveSizeRow(idx)}
                    onBlur={() => window.setTimeout(() => setActiveSizeRow(null), 150)}
                    onChange={(e) => setItem(idx, { h: e.target.value })}
                  />
                </div>
                {matches.length > 0 && (
                  <ul className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)] shadow-lg">
                    {matches.map((s) => (
                      <li key={s.id}>
                        <button
                          type="button"
                          className="flex min-h-11 w-full items-center justify-between px-3 py-2 text-left text-base text-[var(--text)] active:bg-[var(--bg)]"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            applySize(idx, s);
                          }}
                        >
                          <span>{sizeLabel(s)}</span>
                          <span className="text-sm text-[var(--dim)]">
                            HSN {s.hsn}
                            {s.ratePaise > 0 ? ` · Rate ₹${paiseToDisplay(s.ratePaise)}` : ""}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
                </>
              )}

              <div className="mt-3 grid grid-cols-3 gap-2">
                <div>
                  <label className={labelCls} htmlFor={`hsn-${idx}`}>HSN</label>
                  <input
                    id={`hsn-${idx}`}
                    className={inputCls}
                    inputMode="numeric"
                    value={item.hsn}
                    onChange={(e) => setItem(idx, { hsn: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor={`qty-${idx}`}>Qty (Nos.)</label>
                  <input
                    id={`qty-${idx}`}
                    className={inputCls}
                    type="number"
                    inputMode="numeric"
                    min={0}
                    value={item.qtyText}
                    onChange={(e) => setItem(idx, { qtyText: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor={`rate-${idx}`}>Rate ₹</label>
                  <input
                    id={`rate-${idx}`}
                    className={inputCls}
                    inputMode="decimal"
                    placeholder="515"
                    value={item.rateText}
                    onChange={(e) => setItem(idx, { rateText: e.target.value })}
                  />
                </div>
              </div>
              <div className="mt-2 text-right text-base text-[var(--text)]">
                Amount: <span className="font-semibold">₹{paiseToDisplay(amount)}</span>
              </div>
            </div>
          );
        })}
      </div>
      <button
        type="button"
        className="mt-3 min-h-12 w-full rounded-lg border border-[var(--accent)] px-4 py-3 text-base font-semibold text-[var(--accent)]"
        onClick={() =>
          setDraft((d) => ({
            ...d,
            items: [
              ...d.items,
              {
                l: "",
                w: "",
                h: "",
                desc: "",
                hsn: draft.billType === "PARTS" ? PARTS_HSN : settings.defaultHsn,
                qtyText: "",
                rateText: "",
              },
            ],
          }))
        }
      >
        + Add one more item
      </button>

      {/* Saved descriptions manager (PARTS bills only): the permanent
          list itself can be added to, edited and deleted here — the
          saved rate or description changes whenever the user changes it. */}
      {draft.billType === "PARTS" && (
        <details className="mt-4">
          <summary className="min-h-11 cursor-pointer py-2 text-base font-medium text-[var(--accent)]">
            Saved descriptions — add / edit / delete
          </summary>
          <div className="pt-1">
            <ul className="divide-y divide-[var(--border)]">
              {parts.map((p) => (
                <li key={p.id} className="flex min-h-12 items-center justify-between gap-2 py-1.5">
                  <span className="text-base text-[var(--text)]">
                    {p.desc}
                    <span className="block text-sm text-[var(--dim)]">
                      HSN {p.hsn} · Rate ₹{paiseToDisplay(p.ratePaise)}
                    </span>
                  </span>
                  <span className="flex shrink-0 gap-1">
                    <button
                      type="button"
                      className="min-h-9 px-2 text-base font-medium text-[var(--accent)]"
                      onClick={() => {
                        setPartForm({
                          id: p.id,
                          desc: p.desc,
                          hsn: p.hsn,
                          rateText: rateTextOf(p.ratePaise),
                        });
                        setPartFormError("");
                        setConfirmDeletePartId(null);
                      }}
                    >
                      Edit
                    </button>
                    {confirmDeletePartId === p.id ? (
                      <button
                        type="button"
                        disabled={deletePart.isPending}
                        className="min-h-9 px-2 text-base font-semibold text-red-600 disabled:opacity-60"
                        onClick={() => deletePart.mutate(p.id)}
                      >
                        Tap again to delete
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="min-h-9 px-2 text-base font-medium text-red-600"
                        onClick={() => setConfirmDeletePartId(p.id)}
                      >
                        Delete
                      </button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            {parts.length === 0 && (
              <p className="py-2 text-sm text-[var(--dim)]">No saved descriptions yet — add the first one below.</p>
            )}
            <div className="mt-2 rounded-xl border border-[var(--border)] p-3">
              <span className="text-base font-semibold text-[var(--text)]">
                {partForm.id ? "Edit saved description" : "Add a saved description"}
              </span>
              <div className="mt-2">
                <label className={labelCls} htmlFor="part-form-desc">Description</label>
                <input
                  id="part-form-desc"
                  {...FIELDS.savePart.desc}
                  className={inputCls}
                  autoComplete="off"
                  value={partForm.desc}
                  onChange={(e) => setPartForm((f) => ({ ...f, desc: e.target.value }))}
                />
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <div>
                  <label className={labelCls} htmlFor="part-form-hsn">HSN</label>
                  <input
                    id="part-form-hsn"
                    {...FIELDS.savePart.hsn}
                    className={inputCls}
                    inputMode="numeric"
                    value={partForm.hsn}
                    onChange={(e) => setPartForm((f) => ({ ...f, hsn: e.target.value }))}
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor="part-form-rate">Rate ₹</label>
                  <input
                    id="part-form-rate"
                    className={inputCls}
                    inputMode="decimal"
                    placeholder="15.68"
                    value={partForm.rateText}
                    onChange={(e) => setPartForm((f) => ({ ...f, rateText: e.target.value }))}
                  />
                </div>
              </div>
              {partFormError && (
                <p className="mt-2 text-sm font-medium text-red-600">{partFormError}</p>
              )}
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  disabled={savePart.isPending}
                  className="min-h-11 flex-1 rounded-lg bg-[var(--accent)] px-3 py-2 text-base font-semibold text-white disabled:opacity-60"
                  onClick={trySavePart}
                >
                  {savePart.isPending ? "Saving…" : partForm.id ? "Save changes" : "Add description"}
                </button>
                {partForm.id && (
                  <button
                    type="button"
                    className="min-h-11 rounded-lg border border-[var(--border)] px-3 py-2 text-base font-semibold text-[var(--text)]"
                    onClick={() => {
                      setPartForm({ desc: "", hsn: PARTS_HSN, rateText: "" });
                      setPartFormError("");
                    }}
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
          </div>
        </details>
      )}

      {/* Forwarding + totals */}
      <div className="mt-4">
        <label className={labelCls} htmlFor="forwarding">Forwarding Charges ₹ (if any)</label>
        <input
          id="forwarding"
          className={inputCls}
          inputMode="decimal"
          placeholder="0"
          value={draft.forwardingText}
          onChange={(e) => set({ forwardingText: e.target.value })}
        />
      </div>

      <div className="mt-4 rounded-xl bg-[var(--bg)] p-3 text-base text-[var(--text)]">
        <div className="flex justify-between py-0.5">
          <span>Sub Total</span>
          <span>₹{paiseToDisplay(totals.subTotalPaise)}</span>
        </div>
        {draft.state === "MH" ? (
          <>
            <div className="flex justify-between py-0.5">
              <span>CGST {bpsToPercentLabel(Math.floor(draft.gstRateBps / 2))}%</span>
              <span>₹{paiseToDisplay(totals.cgstPaise)}</span>
            </div>
            <div className="flex justify-between py-0.5">
              <span>SGST {bpsToPercentLabel(draft.gstRateBps - Math.floor(draft.gstRateBps / 2))}%</span>
              <span>₹{paiseToDisplay(totals.sgstPaise)}</span>
            </div>
          </>
        ) : (
          <div className="flex justify-between py-0.5">
            <span>IGST {bpsToPercentLabel(draft.gstRateBps)}%</span>
            <span>₹{paiseToDisplay(totals.igstPaise)}</span>
          </div>
        )}
        {totals.forwardingPaise > 0 && (
          <div className="flex justify-between py-0.5">
            <span>Forwarding Charges</span>
            <span>₹{paiseToDisplay(totals.forwardingPaise)}</span>
          </div>
        )}
        <div className="mt-1 flex justify-between border-t border-[var(--border)] pt-2 text-lg font-bold">
          <span>Grand Total</span>
          <span>₹{paiseToDisplay(totals.grandTotalPaise)}</span>
        </div>
      </div>

      {/* Live preview */}
      <h2 className="no-print mt-5 text-lg font-semibold text-[var(--text)]">Bill preview</h2>
      <div className="bill-print-zone mt-2 overflow-hidden rounded-lg border border-[var(--border)]">
        <ScaledBillPaper
          settings={settings}
          bill={{
            billType: draft.billType,
            invoiceNo: draft.invoiceNo,
            invoiceDate: draft.invoiceDate,
            challanNo: draft.challanNo,
            challanDate: draft.challanDate,
            poNo: draft.poNo,
            poDate: draft.poDate,
            companyName: draft.companyName,
            address: draft.address,
            gstin: draft.gstin,
            codeNo: draft.codeNo,
            panNo: draft.panNo,
            phone: draft.phone,
            state: draft.state,
            gstRateBps: draft.gstRateBps,
            forwardingPaise,
          }}
          totals={totals}
        />
      </div>

      {saveError && (
        <p className="mt-3 text-sm font-medium text-red-600">
          {saveError}
          {saveError !== SAVE_SLOW_MSG ? " Tap Save again to retry." : ""}
        </p>
      )}
      <div className="mt-4 flex gap-2 pb-2">
        {onCancel && (
          <button
            type="button"
            className="min-h-12 flex-1 rounded-lg border border-[var(--border)] px-4 py-3 text-base font-semibold text-[var(--text)]"
            onClick={onCancel}
          >
            Cancel
          </button>
        )}
        <button
          type="button"
          disabled={save.isPending}
          className="min-h-12 flex-[2] rounded-lg bg-[var(--accent)] px-4 py-3 text-lg font-bold text-white disabled:opacity-60"
          onClick={trySave}
        >
          {save.isPending ? "Saving…" : draft.id ? "Save changes" : "Save bill"}
        </button>
      </div>
    </div>
  );
}
