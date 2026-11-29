// Companies: every customer company with its address, GSTIN, Code No.,
// PAN No., phone, state and GST rate kept together, plus its bills history.

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { actionFields } from "../fields";
import { api, type ApiResponse } from "../api";
import {
bpsToPercentLabel,
formatBillDate,
paiseToDisplay,
parsePercentToBps,
} from "../lib/money";
import { Toggle, inputCls, labelCls } from "./BillEditor";
import { withTimeout } from "../lib/timeout";

const FIELDS = actionFields<typeof Actions>();

export type Company = ApiResponse<typeof api, "listCompanies">["companies"][number];

interface CompanyFormState {
  id?: number;
  name: string;
  address: string;
  gstin: string;
  codeNo: string;
  panNo: string;
  phone: string;
  state: "MH" | "OTHER";
  gstRateBps: number;
}

function blankForm(): CompanyFormState {
  return {
    name: "",
    address: "",
    gstin: "",
    codeNo: "",
    panNo: "",
    phone: "",
    state: "MH",
    gstRateBps: 500,
  };
}

function CompanyForm({
  initial,
  onDone,
}: {
  initial: CompanyFormState;
  onDone: () => void;
}) {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState("");
  const [customGst, setCustomGst] = useState("");
  const queryClient = useQueryClient();
  const set = (patch: Partial<CompanyFormState>) => setForm((f) => ({ ...f, ...patch }));

  const save = useMutation({
    mutationFn: async () =>
      await withTimeout(
        () =>
          api.saveCompany({
            id: form.id,
            name: form.name.trim(),
            address: form.address.trim(),
            gstin: form.gstin.trim(),
            codeNo: form.codeNo.trim(),
            panNo: form.panNo.trim(),
            phone: form.phone.trim(),
            state: form.state,
            gstRateBps: form.gstRateBps,
          }),
        30_000,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["companies"] });
      onDone();
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not save. Please try again."),
  });

  const isCustom = form.gstRateBps !== 500 && form.gstRateBps !== 1800;

  return (
    <div>
      <div>
        <label className={labelCls} htmlFor="co-name">Company name *</label>
        <input
          id="co-name"
          {...FIELDS.saveCompany.name}
          className={inputCls}
          value={form.name}
          onChange={(e) => set({ name: e.target.value })}
        />
      </div>
      <div className="mt-3">
        <label className={labelCls} htmlFor="co-address">Full address</label>
        <textarea
          id="co-address"
          {...FIELDS.saveCompany.address}
          className={inputCls}
          rows={3}
          value={form.address}
          onChange={(e) => set({ address: e.target.value })}
        />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <div>
          <label className={labelCls} htmlFor="co-gstin">GSTIN No.</label>
          <input
            id="co-gstin"
            {...FIELDS.saveCompany.gstin}
            className={inputCls}
            value={form.gstin}
            onChange={(e) => set({ gstin: e.target.value })}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="co-phone">Phone</label>
          <input
            id="co-phone"
            {...FIELDS.saveCompany.phone}
            type="tel"
            className={inputCls}
            value={form.phone}
            onChange={(e) => set({ phone: e.target.value })}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="co-code">Code No.</label>
          <input
            id="co-code"
            {...FIELDS.saveCompany.codeNo}
            className={inputCls}
            value={form.codeNo}
            onChange={(e) => set({ codeNo: e.target.value })}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="co-pan">PAN No.</label>
          <input
            id="co-pan"
            {...FIELDS.saveCompany.panNo}
            className={inputCls}
            value={form.panNo}
            onChange={(e) => set({ panNo: e.target.value })}
          />
        </div>
      </div>
      <div className="mt-4">
        <span className={labelCls}>State</span>
        <Toggle
          ariaLabel="Company state"
          value={form.state}
          onChange={(v) => set({ state: v })}
          options={[
            { value: "MH", label: "Maharashtra" },
            { value: "OTHER", label: "Other state" },
          ]}
        />
      </div>
      <div className="mt-3">
        <span className={labelCls}>GST rate</span>
        <Toggle
          ariaLabel="GST rate"
          value={isCustom ? "CUSTOM" : String(form.gstRateBps)}
          onChange={(v) => {
            if (v !== "CUSTOM") set({ gstRateBps: Number(v) });
          }}
          options={[
            { value: "500", label: "GST 5%" },
            { value: "1800", label: "GST 18%" },
            { value: "CUSTOM", label: "Other %" },
          ]}
        />
        {(isCustom || customGst) && (
          <div className="mt-2 flex items-center gap-2">
            <input
              aria-label="Custom GST percent"
              className={inputCls}
              inputMode="decimal"
              placeholder="e.g. 12"
              value={customGst || bpsToPercentLabel(form.gstRateBps)}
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
      {error && <p className="mt-3 text-sm font-medium text-red-600">{error}</p>}
      <div className="mt-4 flex gap-2">
        <button
          type="button"
          className="min-h-12 flex-1 rounded-lg border border-[var(--border)] px-4 py-3 text-base font-semibold text-[var(--text)]"
          onClick={onDone}
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={save.isPending}
          className="min-h-12 flex-[2] rounded-lg bg-[var(--accent)] px-4 py-3 text-base font-bold text-white disabled:opacity-60"
          onClick={() => {
            if (!form.name.trim()) {
              setError("Please type the company name.");
              return;
            }
            setError("");
            save.mutate();
          }}
        >
          {save.isPending ? "Saving…" : "Save company"}
        </button>
      </div>
    </div>
  );
}

function CompanyDetail({
  company,
  onBack,
  onNewBill,
  onOpenBill,
}: {
  company: Company;
  onBack: () => void;
  onNewBill: (c: Company) => void;
  onOpenBill: (billId: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const queryClient = useQueryClient();
  const bills = useQuery({
    queryKey: ["bills", { companyId: company.id }],
    queryFn: () => withTimeout(() => api.listBills({ companyId: company.id, limit: 200 }), 30_000),
    retry: false,
  });
  const del = useMutation({
    mutationFn: async () =>
      await withTimeout(() => api.deleteCompany({ id: company.id }), 30_000),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["companies"] });
      onBack();
    },
    onError: () => setConfirmDelete(false),
  });

  if (editing) {
    return (
      <div>
        <h2 className="mb-3 text-xl font-bold text-[var(--text)]">Edit company</h2>
        <CompanyForm
          initial={{ ...company }}
          onDone={() => setEditing(false)}
        />
      </div>
    );
  }

  const rows: [string, string][] = [
    ["Address", company.address || "—"],
    ["GSTIN No.", company.gstin || "—"],
    ["Code No.", company.codeNo || "—"],
    ["PAN No.", company.panNo || "—"],
    ["Phone", company.phone || "—"],
    ["State", company.state === "MH" ? "Maharashtra (CGST + SGST)" : "Other state (IGST)"],
    ["GST rate", `${bpsToPercentLabel(company.gstRateBps)}%`],
  ];

  return (
    <div>
      <button type="button" className="min-h-11 py-2 text-base font-medium text-[var(--accent)]" onClick={onBack}>
        ← All companies
      </button>
      <h2 className="text-xl font-bold text-[var(--text)]">{company.name}</h2>
      <dl className="mt-3 space-y-2">
        {rows.map(([k, v]) => (
          <div key={k} className="flex gap-3 text-base">
            <dt className="w-28 shrink-0 text-[var(--dim)]">{k}</dt>
            <dd className="whitespace-pre-line text-[var(--text)]">{v}</dd>
          </div>
        ))}
      </dl>

      <button
        type="button"
        className="mt-4 min-h-12 w-full rounded-lg bg-[var(--accent)] px-4 py-3 text-lg font-bold text-white"
        onClick={() => onNewBill(company)}
      >
        + New bill for this company
      </button>
      <div className="mt-2 flex gap-2">
        <button
          type="button"
          className="min-h-11 flex-1 rounded-lg border border-[var(--border)] px-3 py-2 text-base font-semibold text-[var(--text)]"
          onClick={() => setEditing(true)}
        >
          Edit company
        </button>
        {confirmDelete ? (
          <button
            type="button"
            disabled={del.isPending}
            className="min-h-11 flex-1 rounded-lg bg-red-600 px-3 py-2 text-base font-semibold text-white disabled:opacity-60"
            onClick={() => del.mutate()}
          >
            Tap again to delete
          </button>
        ) : (
          <button
            type="button"
            className="min-h-11 flex-1 rounded-lg border border-red-300 px-3 py-2 text-base font-semibold text-red-600"
            onClick={() => setConfirmDelete(true)}
          >
            Delete company
          </button>
        )}
      </div>
      {del.isError && (
        <p className="mt-2 text-sm font-medium text-red-600">
          {del.error instanceof Error ? del.error.message : "Could not delete. Please try again."}
        </p>
      )}

      <h3 className="mt-6 text-lg font-semibold text-[var(--text)]">Bills of this company</h3>
      {bills.isPending && <p className="mt-2 text-[var(--dim)]">Loading…</p>}
      {bills.isError && (
        <div className="mt-2">
          <p className="text-[var(--dim)]">Could not load this company's bills.</p>
          <button
            type="button"
            className="mt-2 min-h-11 rounded-lg border border-[var(--border)] px-4 py-2 text-base font-semibold text-[var(--text)]"
            onClick={() => bills.refetch()}
          >
            Try again
          </button>
        </div>
      )}
      {bills.data && bills.data.bills.length === 0 && (
        <p className="mt-2 text-[var(--dim)]">No bills yet for this company.</p>
      )}
      <ul className="mt-2 divide-y divide-[var(--border)]">
        {bills.data?.bills.map((b) => (
          <li key={b.id}>
            <button
              type="button"
              className="flex min-h-12 w-full items-center justify-between py-2 text-left"
              onClick={() => onOpenBill(b.id)}
            >
              <span className="text-base text-[var(--text)]">
                Bill No. {b.invoiceNo}
                <span className="ml-2 text-sm text-[var(--dim)]">{formatBillDate(b.invoiceDate)}</span>
              </span>
              <span className="text-base font-semibold text-[var(--text)]">
                ₹{paiseToDisplay(b.grandTotalPaise)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CompaniesScreen({
  companies,
  onNewBill,
  onOpenBill,
}: {
  companies: Company[];
  onNewBill: (c: Company) => void;
  onOpenBill: (billId: number) => void;
}) {
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return companies;
    return companies.filter((c) => c.name.toLowerCase().includes(q));
  }, [companies, search]);

  const selected = companies.find((c) => c.id === selectedId);
  if (selected) {
    return (
      <CompanyDetail
        company={selected}
        onBack={() => setSelectedId(null)}
        onNewBill={onNewBill}
        onOpenBill={onOpenBill}
      />
    );
  }

  if (adding) {
    return (
      <div>
        <h2 className="mb-3 text-xl font-bold text-[var(--text)]">Add company</h2>
        <CompanyForm initial={blankForm()} onDone={() => setAdding(false)} />
      </div>
    );
  }

  return (
    <div>
      <div className="flex gap-2">
        <input
          aria-label="Search companies"
          className={inputCls}
          placeholder="Search company name"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      <button
        type="button"
        className="mt-3 min-h-12 w-full rounded-lg bg-[var(--accent)] px-4 py-3 text-lg font-bold text-white"
        onClick={() => setAdding(true)}
      >
        + Add company
      </button>
      {filtered.length === 0 && (
        <p className="mt-6 text-center text-[var(--dim)]">
          {companies.length === 0
            ? "No companies yet. Add one, or just make a bill — the company on the bill is saved here on its own."
            : "No company with this name."}
        </p>
      )}
      <ul className="mt-2 divide-y divide-[var(--border)]">
        {filtered.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              className="flex min-h-14 w-full items-center justify-between py-2 text-left"
              onClick={() => setSelectedId(c.id)}
            >
              <span>
                <span className="block text-base font-medium text-[var(--text)]">{c.name}</span>
                <span className="block text-sm text-[var(--dim)]">
                  {c.state === "MH" ? "Maharashtra" : "Other state"}
                  {c.phone ? ` · ${c.phone}` : ""}
                </span>
              </span>
              <span className="rounded-full bg-[var(--bg)] px-2.5 py-1 text-sm font-semibold text-[var(--text)]">
                GST {bpsToPercentLabel(c.gstRateBps)}%
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
