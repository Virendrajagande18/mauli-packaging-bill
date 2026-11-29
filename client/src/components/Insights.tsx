// Insights: simple big money numbers from the saved bills. No charts.

import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { monthKey, monthLabel, paiseToDisplay, todayIso } from "../lib/money";
import { withTimeout } from "../lib/timeout";

function BigNumber({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="text-sm font-medium text-[var(--dim)]">{label}</div>
      <div className="mt-1 text-3xl font-bold text-[var(--text)]">{value}</div>
      {sub && <div className="mt-0.5 text-sm text-[var(--dim)]">{sub}</div>}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between py-2 text-base">
      <span className="text-[var(--text)]">{label}</span>
      <span className="font-semibold text-[var(--text)]">{value}</span>
    </div>
  );
}

export function InsightsScreen() {
  const today = todayIso();
  const insights = useQuery({
    queryKey: ["insights", { today, month: monthKey(today) }],
    queryFn: () => withTimeout(() => api.getInsights({ today, month: monthKey(today) }), 30_000),
    retry: false,
  });

  if (insights.isPending) return <p className="py-8 text-center text-[var(--dim)]">Loading…</p>;
  if (insights.isError || !insights.data) {
    return (
      <div className="py-8 text-center">
        <p className="text-[var(--dim)]">Could not load the numbers.</p>
        <button
          type="button"
          className="mt-3 min-h-11 rounded-lg border border-[var(--border)] px-4 py-2 text-base font-semibold text-[var(--text)]"
          onClick={() => insights.refetch()}
        >
          Try again
        </button>
      </div>
    );
  }

  const d = insights.data;
  const rs = (p: number) => `₹${paiseToDisplay(p)}`;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <BigNumber
          label="Billed today"
          value={rs(d.today.grandTotalPaise)}
          sub={`${d.today.bills} bill${d.today.bills === 1 ? "" : "s"}`}
        />
        <BigNumber
          label="Billed this month"
          value={rs(d.thisMonth.grandTotalPaise)}
          sub={`${d.thisMonth.bills} bill${d.thisMonth.bills === 1 ? "" : "s"}`}
        />
        <BigNumber
          label="Billed all time"
          value={rs(d.allTime.grandTotalPaise)}
          sub={`${d.allTime.bills} bill${d.allTime.bills === 1 ? "" : "s"}`}
        />
      </div>

      <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h2 className="text-lg font-semibold text-[var(--text)]">All time money</h2>
        <div className="mt-1 divide-y divide-[var(--border)]">
          <Row label="Total goods value (Sub Total)" value={rs(d.allTime.subTotalPaise)} />
          <Row label="Total GST" value={rs(d.allTime.taxPaise)} />
          <Row label="CGST" value={rs(d.allTime.cgstPaise)} />
          <Row label="SGST" value={rs(d.allTime.sgstPaise)} />
          <Row label="IGST" value={rs(d.allTime.igstPaise)} />
          <Row label="Total billed (Grand Total)" value={rs(d.allTime.grandTotalPaise)} />
          <Row label="Number of bills" value={String(d.allTime.bills)} />
        </div>
      </div>

      {d.topCompanies.length > 0 && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <h2 className="text-lg font-semibold text-[var(--text)]">Top companies</h2>
          <div className="mt-1 divide-y divide-[var(--border)]">
            {d.topCompanies.map((c) => (
              <div key={c.companyName} className="flex items-center justify-between py-2 text-base">
                <span className="text-[var(--text)]">
                  {c.companyName}
                  <span className="ml-2 text-sm text-[var(--dim)]">
                    {c.bills} bill{c.bills === 1 ? "" : "s"}
                  </span>
                </span>
                <span className="font-semibold text-[var(--text)]">{rs(c.grandTotalPaise)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {d.months.length > 0 && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <h2 className="text-lg font-semibold text-[var(--text)]">Month by month</h2>
          <div className="mt-1 divide-y divide-[var(--border)]">
            {d.months.map((m) => (
              <div key={m.month} className="py-2">
                <div className="flex items-center justify-between text-base">
                  <span className="font-medium text-[var(--text)]">{monthLabel(m.month)}</span>
                  <span className="font-semibold text-[var(--text)]">{rs(m.grandTotalPaise)}</span>
                </div>
                <div className="text-sm text-[var(--dim)]">
                  {m.bills} bill{m.bills === 1 ? "" : "s"} · Goods {rs(m.subTotalPaise)} · GST{" "}
                  {rs(m.taxPaise)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {d.allTime.bills === 0 && (
        <p className="py-4 text-center text-[var(--dim)]">
          No bills saved yet. Numbers will show here after the first bill.
        </p>
      )}
    </div>
  );
}
