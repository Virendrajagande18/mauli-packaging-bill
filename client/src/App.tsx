import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { actionFields } from "./fields";
import { api, type ApiResponse } from "./api";
import {
bpsToPercentLabel,
formatBillDate,
paiseToDisplay,
type BillTotals,
} from "./lib/money";
import { billPdfFileName, type PdfBill } from "./lib/pdf";
import { SLOW_MSG, withTimeout } from "./lib/timeout";
import {
  billsFolderState,
  chooseBillsFolder,
  downloadBillPdf,
  printBill,
  shareBillPdf,
} from "./lib/share";
import { BillEditor, draftFromBill, emptyDraft } from "./components/BillEditor";
import { ScaledBillPaper } from "./components/BillPaper";
import { CompaniesScreen, type Company } from "./components/Companies";
import { SizesScreen } from "./components/Sizes";
import { InsightsScreen } from "./components/Insights";
import { SettingsScreen } from "./components/SettingsScreen";

const FIELDS = actionFields<typeof Actions>();

type Settings = ApiResponse<typeof api, "getSettings">["settings"];
type SavedBill = ApiResponse<typeof api, "saveBill">["bill"];
type Tab = "new" | "bills" | "companies" | "sizes" | "insights" | "settings";

function totalsOf(bill: SavedBill): BillTotals {
  return {
    lines: bill.items
      .filter((i) => i.qty > 0 && i.ratePaise > 0)
      .map((item) => ({ item, amountPaise: item.qty * item.ratePaise })),
    subTotalPaise: bill.subTotalPaise,
    cgstPaise: bill.cgstPaise,
    sgstPaise: bill.sgstPaise,
    igstPaise: bill.igstPaise,
    taxPaise: bill.taxPaise,
    forwardingPaise: bill.forwardingPaise,
    grandTotalPaise: bill.grandTotalPaise,
  };
}

function pdfBillOf(bill: SavedBill): PdfBill {
  return {
    billType: bill.billType,
    invoiceNo: bill.invoiceNo,
    invoiceDate: bill.invoiceDate,
    challanNo: bill.challanNo,
    challanDate: bill.challanDate,
    poNo: bill.poNo,
    poDate: bill.poDate,
    companyName: bill.companyName,
    address: bill.address,
    gstin: bill.gstin,
    codeNo: bill.codeNo,
    panNo: bill.panNo,
    phone: bill.phone,
    state: bill.state,
    gstRateBps: bill.gstRateBps,
    forwardingPaise: bill.forwardingPaise,
  };
}

function BillView({
  billId,
  settings,
  justSaved,
  onBack,
  onEdit,
  onDeleted,
}: {
  billId: number;
  settings: Settings;
  justSaved?: boolean;
  onBack: () => void;
  onEdit: (bill: SavedBill) => void;
  onDeleted: () => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState<"" | "download" | "print" | "whatsapp">("");
  const [folderState, setFolderState] = useState<{
    pickerAvailable: boolean;
    parentName: string | null;
  } | null>(null);

  useEffect(() => {
    let live = true;
    void billsFolderState().then((s) => {
      if (live) setFolderState(s);
    });
    return () => {
      live = false;
    };
  }, []);
  const queryClient = useQueryClient();
  const billQuery = useQuery({
    queryKey: ["bill", billId],
    queryFn: () => withTimeout(() => api.getBill({ id: billId }), 30_000),
    retry: false,
  });
  const del = useMutation({
    mutationFn: async () => await withTimeout(() => api.deleteBill({ id: billId }), 30_000),
    onSuccess: () => {
      queryClient.invalidateQueries();
      onDeleted();
    },
    onError: () => setConfirmDelete(false),
  });

  if (billQuery.isPending) return <p className="py-8 text-center text-[var(--dim)]">Loading…</p>;
  if (billQuery.isError || !billQuery.data) {
    return (
      <div className="py-8 text-center">
        <p className="text-[var(--dim)]">This bill could not be opened.</p>
        <button
          type="button"
          className="mt-3 min-h-11 rounded-lg border border-[var(--border)] px-4 py-2 text-base font-semibold text-[var(--text)]"
          onClick={onBack}
        >
          Back to bills
        </button>
      </div>
    );
  }

  const bill = billQuery.data.bill;
  const totals = totalsOf(bill);
  const pdfBill = pdfBillOf(bill);
  const pdfName = billPdfFileName(bill.invoiceNo);

  // Every bill action runs with a hard time limit: whatever happens, the
  // button comes back and a message shows — never a stuck "Working…".
  async function timed<T>(fn: () => Promise<T>): Promise<T | "timeout"> {
    try {
      return await withTimeout(fn, 90_000);
    } catch {
      return "timeout";
    }
  }

  const actionBtn =
    "min-h-12 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-3 text-base font-semibold text-[var(--text)]";

  return (
    <div>
      {justSaved && (
        <p className="no-print mb-3 rounded-lg border border-[var(--accent)] px-3 py-2 text-base font-semibold text-[var(--accent)]">
          Bill saved ✓ — Bill No. {bill.invoiceNo} is now in your Bills list.
        </p>
      )}
      <div className="no-print flex items-center justify-between">
        <button
          type="button"
          className="min-h-11 py-2 text-base font-medium text-[var(--accent)]"
          onClick={onBack}
        >
          ← Back
        </button>
        <span className="text-base font-semibold text-[var(--text)]">
          Bill No. {bill.invoiceNo} · ₹{paiseToDisplay(bill.grandTotalPaise)}
        </span>
      </div>

      <div className="bill-print-zone overflow-hidden rounded-lg border border-[var(--border)]">
        <ScaledBillPaper settings={settings} bill={pdfBill} totals={totals} />
      </div>

      <div className="no-print mt-4 grid grid-cols-3 gap-2">
        <button
          type="button"
          disabled={busy !== ""}
          className={`${actionBtn} disabled:opacity-60`}
          onClick={async () => {
            setBusy("download");
            setNote("");
            const outcome = await timed(() => downloadBillPdf(settings, pdfBill, totals));
            setBusy("");
            setNote(
              outcome === "timeout"
                ? SLOW_MSG
                : outcome === "folder"
                  ? `PDF saved on this phone in Mauli Packaging / Bills as ${pdfName}.`
                  : outcome === "shared"
                    ? "Share sheet opened — tap Save to Files and choose the Mauli Packaging / Bills folder; your phone remembers it for next time."
                    : outcome === "downloaded"
                      ? `PDF downloaded — ${pdfName} is in your Downloads folder.`
                      : outcome === "cancelled"
                        ? "Save cancelled — nothing was saved."
                        : "Could not make the PDF. Please try again.",
            );
          }}
        >
          {busy === "download" ? "Working…" : "Download PDF"}
        </button>
        <button
          type="button"
          disabled={busy !== ""}
          className={`${actionBtn} disabled:opacity-60`}
          onClick={async () => {
            setBusy("print");
            setNote("");
            const outcome = await timed(() => printBill(settings, pdfBill, totals));
            setBusy("");
            setNote(
              outcome === "timeout"
                ? SLOW_MSG
                : outcome === "shared"
                  ? "Share sheet opened — tap Print in it to print the bill."
                  : outcome === "opened"
                    ? "Bill PDF opened — tap the Print button in the PDF viewer to print it."
                    : outcome === "cancelled"
                      ? "Print cancelled."
                      : outcome === "failed"
                        ? "Could not open print. Please try again."
                        : "",
            );
          }}
        >
          {busy === "print" ? "Working…" : "Print"}
        </button>
        <button
          type="button"
          disabled={busy !== ""}
          className="min-h-12 rounded-lg bg-[#1faa55] px-3 py-3 text-base font-bold text-white disabled:opacity-60"
          onClick={async () => {
            setBusy("whatsapp");
            setNote("");
            const outcome = await timed(() => shareBillPdf(settings, pdfBill, totals));
            setBusy("");
            setNote(
              outcome === "timeout"
                ? SLOW_MSG
                : outcome === "shared"
                  ? "Share sheet opened — tap WhatsApp and pick the company; the bill PDF is attached, ready to send."
                  : outcome === "whatsapp"
                    ? `WhatsApp opened for ${bill.companyName} with the full bill details typed in the chat — just tap Send. The bill PDF is also saved on this phone in Mauli Packaging / Bills as ${pdfName} — in the chat, tap + → Document and pick it to attach the PDF too.`
                    : outcome === "whatsapp-download"
                      ? `WhatsApp opened for ${bill.companyName} with the full bill details typed in the chat — just tap Send. The bill PDF was also downloaded as ${pdfName} — in the chat, tap + → Document and pick it to attach the PDF too.`
                      : outcome === "picker"
                        ? `The bill PDF was saved on this phone as ${pdfName}, but no phone number is saved for this company, so their chat could not open directly. Add the phone in Companies, then WhatsApp will open their chat with the bill — or open WhatsApp yourself and attach ${pdfName}.`
                        : outcome === "cancelled"
                          ? "Share cancelled."
                          : "Could not open WhatsApp. Please try again.",
            );
          }}
        >
          {busy === "whatsapp" ? "Working…" : "WhatsApp"}
        </button>
      </div>
      {note && <p className="no-print mt-2 text-sm text-[var(--dim)]">{note}</p>}

      {folderState?.pickerAvailable && (
        <div className="no-print mt-2 flex items-center justify-between gap-2">
          <p className="text-sm text-[var(--dim)]">
            {folderState.parentName
              ? `Bill PDFs save into Mauli Packaging / Bills (inside “${folderState.parentName}”).`
              : "Want bill PDFs saved into a Bills folder on this phone?"}
          </p>
          <button
            type="button"
            className="min-h-9 shrink-0 px-2 text-base font-medium text-[var(--accent)]"
            onClick={async () => {
              const r = await chooseBillsFolder();
              if (r.outcome === "chosen") {
                setFolderState({ pickerAvailable: true, parentName: r.parentName });
                setNote(
                  `Bills folder set — bill PDFs will now save into Mauli Packaging / Bills inside “${r.parentName}”.`,
                );
              } else if (r.outcome === "cancelled") {
                setNote("Folder choice cancelled — downloads keep using the normal save / share.");
              } else {
                setNote("This browser cannot save into a folder directly — downloads keep using the normal save / share.");
              }
            }}
          >
            {folderState.parentName ? "Change folder" : "Choose Bills folder"}
          </button>
        </div>
      )}

      <div className="no-print mt-2 grid grid-cols-2 gap-2 pb-2">
        <button type="button" className={actionBtn} onClick={() => onEdit(bill)}>
          Edit bill
        </button>
        {confirmDelete ? (
          <button
            type="button"
            disabled={del.isPending}
            className="min-h-12 rounded-lg bg-red-600 px-3 py-3 text-base font-semibold text-white disabled:opacity-60"
            onClick={() => del.mutate()}
          >
            Tap again to delete
          </button>
        ) : (
          <button
            type="button"
            className="min-h-12 rounded-lg border border-red-300 px-3 py-3 text-base font-semibold text-red-600"
            onClick={() => setConfirmDelete(true)}
          >
            Delete bill
          </button>
        )}
      </div>
      {del.isError && (
        <p className="no-print mt-1 text-sm font-medium text-red-600">
          {del.error instanceof Error ? del.error.message : "Could not delete. Please try again."}
        </p>
      )}
    </div>
  );
}

function BillsScreen({
  companies,
  onOpenBill,
}: {
  companies: Company[];
  onOpenBill: (id: number) => void;
}) {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [month, setMonth] = useState("");
  const [companyId, setCompanyId] = useState("");

  // Search runs on the server; debounce so each keystroke is not a query.
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const hasFilter = debouncedSearch !== "" || month !== "" || companyId !== "";
  const bills = useQuery({
    queryKey: ["bills", { search: debouncedSearch, month, companyId }],
    queryFn: () =>
      withTimeout(
        () =>
          api.listBills({
            limit: 500,
            search: debouncedSearch || undefined,
            month: month || undefined,
            companyId: companyId ? Number(companyId) : undefined,
          }),
        30_000,
      ),
    retry: false,
  });

  const list = bills.data?.bills ?? [];
  const filterCls =
    "min-h-11 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-2 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]";

  return (
    <div>
      <input
        aria-label="Search bills"
        {...FIELDS.listBills.search}
        className="w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]"
        placeholder="Search bill no., company, date or amount"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className="mt-2 grid grid-cols-2 gap-2">
        <input
          aria-label="Filter by month"
          type="month"
          className={filterCls}
          value={month}
          onChange={(e) => setMonth(e.target.value)}
        />
        <select
          aria-label="Filter by company"
          className={filterCls}
          value={companyId}
          onChange={(e) => setCompanyId(e.target.value)}
        >
          <option value="">All companies</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      {hasFilter && (
        <div className="mt-2 flex items-center justify-between">
          <span className="text-sm text-[var(--dim)]">
            {bills.data ? `${bills.data.count} bill${bills.data.count === 1 ? "" : "s"} found` : ""}
          </span>
          <button
            type="button"
            className="min-h-9 px-2 text-base font-medium text-[var(--accent)]"
            onClick={() => {
              setSearch("");
              setDebouncedSearch("");
              setMonth("");
              setCompanyId("");
            }}
          >
            Clear search
          </button>
        </div>
      )}
      {bills.isPending && <p className="mt-6 text-center text-[var(--dim)]">Loading…</p>}
      {bills.isError && (
        <div className="mt-6 text-center">
          <p className="text-[var(--dim)]">Could not load bills.</p>
          <button
            type="button"
            className="mt-3 min-h-11 rounded-lg border border-[var(--border)] px-4 py-2 text-base font-semibold text-[var(--text)]"
            onClick={() => bills.refetch()}
          >
            Try again
          </button>
        </div>
      )}
      {bills.data && list.length === 0 && (
        <p className="mt-6 text-center text-[var(--dim)]">
          {hasFilter
            ? "No bill found for this search."
            : "No bills saved yet. Your saved bills will show here."}
        </p>
      )}
      <ul className="mt-2 divide-y divide-[var(--border)]">
        {list.map((b) => (
          <li key={b.id}>
            <button
              type="button"
              className="flex min-h-14 w-full items-center justify-between py-2 text-left"
              onClick={() => onOpenBill(b.id)}
            >
              <span>
                <span className="block text-base font-medium text-[var(--text)]">
                  Bill No. {b.invoiceNo} · {b.companyName}
                </span>
                <span className="block text-sm text-[var(--dim)]">
                  {b.billType === "PARTS" ? "Parts bill · " : ""}
                  {formatBillDate(b.invoiceDate)} · GST {bpsToPercentLabel(b.gstRateBps)}%
                  {b.state === "OTHER" ? " (IGST)" : ""}
                </span>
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

const TABS: { key: Tab; label: string }[] = [
  { key: "new", label: "New Bill" },
  { key: "bills", label: "Bills" },
  { key: "companies", label: "Companies" },
  { key: "sizes", label: "Sizes" },
  { key: "insights", label: "Insights" },
  { key: "settings", label: "Settings" },
];

export function App() {
  const [tab, setTab] = useState<Tab>("new");
  const [viewBillId, setViewBillId] = useState<number | null>(null);
  const [editingBill, setEditingBill] = useState<SavedBill | null>(null);
  const [editorSession, setEditorSession] = useState(0);
  const [presetCompany, setPresetCompany] = useState<Company | undefined>(undefined);
  const [justSaved, setJustSaved] = useState(false);

  const settingsQuery = useQuery({
    queryKey: ["settings"],
    queryFn: () => withTimeout(() => api.getSettings({}), 30_000),
    retry: false,
  });
  const companiesQuery = useQuery({
    queryKey: ["companies"],
    queryFn: () => withTimeout(() => api.listCompanies({}), 30_000),
  });
  const sizesQuery = useQuery({
    queryKey: ["sizes"],
    queryFn: () => withTimeout(() => api.listSizes({}), 30_000),
  });
  const partsQuery = useQuery({
    queryKey: ["parts"],
    queryFn: () => withTimeout(() => api.listParts({}), 30_000),
  });

  const settings = settingsQuery.data?.settings;
  const companies = companiesQuery.data?.companies ?? [];
  const sizes = sizesQuery.data?.sizes ?? [];
  const parts = partsQuery.data?.parts ?? [];

  const startNewBill = (company?: Company) => {
    setPresetCompany(company);
    setEditorSession((s) => s + 1);
    setEditingBill(null);
    setViewBillId(null);
    setTab("new");
  };

  const openBill = (id: number) => {
    setJustSaved(false);
    setEditingBill(null);
    setViewBillId(id);
  };

  return (
    <div className="min-h-screen bg-[var(--bg)]">
      
      <main className="mx-auto w-full max-w-3xl px-4 pb-28 pt-3">
        {!settings && settingsQuery.isPending && (
          <p className="py-12 text-center text-[var(--dim)]">Loading…</p>
        )}
        {!settings && settingsQuery.isError && (
          <div className="py-12 text-center">
            <p className="text-[var(--dim)]">Could not load. Please check the connection.</p>
            <button
              type="button"
              className="mt-3 min-h-11 rounded-lg border border-[var(--border)] px-4 py-2 text-base font-semibold text-[var(--text)]"
              onClick={() => settingsQuery.refetch()}
            >
              Try again
            </button>
          </div>
        )}

        {settings && editingBill && (
          <div>
            <h1 className="mb-3 text-xl font-bold text-[var(--text)]">
              Edit Bill No. {editingBill.invoiceNo}
            </h1>
            <BillEditor
              key={`edit-${editingBill.id}`}
              initial={draftFromBill(editingBill)}
              settings={settings}
              companies={companies}
              sizes={sizes}
              parts={parts}
              onCancel={() => {
                setViewBillId(editingBill.id);
                setEditingBill(null);
              }}
              onSaved={(bill) => {
                setEditingBill(null);
                setJustSaved(true);
                setViewBillId(bill.id);
              }}
            />
          </div>
        )}

        {settings && !editingBill && viewBillId !== null && (
          <BillView
            billId={viewBillId}
            settings={settings}
            justSaved={justSaved}
            onBack={() => {
              setJustSaved(false);
              setViewBillId(null);
            }}
            onEdit={(bill) => setEditingBill(bill)}
            onDeleted={() => {
              setJustSaved(false);
              setViewBillId(null);
            }}
          />
        )}

        {settings && !editingBill && viewBillId === null && (
          <>
            {tab === "new" && (
              <div>
                <h1 className="mb-3 text-xl font-bold text-[var(--text)]">New Bill</h1>
                <BillEditor
                  key={`new-${editorSession}`}
                  initial={emptyDraft(settings, presetCompany)}
                  settings={settings}
                  companies={companies}
                  sizes={sizes}
                  parts={parts}
                  onSaved={(bill) => {
                    setJustSaved(true);
                    setViewBillId(bill.id);
                  }}
                />
              </div>
            )}
            {tab === "bills" && (
              <div>
                <h1 className="mb-3 text-xl font-bold text-[var(--text)]">Saved Bills</h1>
                <BillsScreen companies={companies} onOpenBill={openBill} />
              </div>
            )}
            {tab === "companies" && (
              <div>
                <h1 className="mb-3 text-xl font-bold text-[var(--text)]">Companies</h1>
                <CompaniesScreen
                  companies={companies}
                  onNewBill={(c) => startNewBill(c)}
                  onOpenBill={openBill}
                />
              </div>
            )}
            {tab === "sizes" && (
              <div>
                <h1 className="mb-3 text-xl font-bold text-[var(--text)]">Sizes</h1>
                <SizesScreen sizes={sizes} defaultHsn={settings.defaultHsn} />
              </div>
            )}
            {tab === "insights" && (
              <div>
                <h1 className="mb-3 text-xl font-bold text-[var(--text)]">Money</h1>
                <InsightsScreen />
              </div>
            )}
            {tab === "settings" && (
              <div>
                <h1 className="mb-3 text-xl font-bold text-[var(--text)]">Settings</h1>
                <SettingsScreen key={settings.nextInvoiceNo} settings={settings} />
              </div>
            )}
          </>
        )}
      </main>

      <nav
        aria-label="Main"
        className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-[var(--border)] bg-[var(--surface)] pb-safe"
      >
        <div className="mx-auto grid max-w-3xl grid-cols-6">
          {TABS.map((t) => {
            const active = tab === t.key && viewBillId === null && !editingBill;
            return (
              <button
                key={t.key}
                type="button"
                aria-current={active ? "page" : undefined}
                className={`min-h-14 px-0.5 py-2 text-xs font-semibold ${
                  active ? "text-[var(--accent)]" : "text-[var(--dim)]"
                }`}
                onClick={() => {
                  if (t.key === "new") {
                    startNewBill(undefined);
                  } else {
                    setEditingBill(null);
                    setViewBillId(null);
                    setTab(t.key);
                  }
                }}
              >
                {t.label}
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
