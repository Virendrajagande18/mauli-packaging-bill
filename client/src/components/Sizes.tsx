// Sizes: every saved packing-case size (Length x Width x Height) with its
// HSN and rate. Add, edit or delete sizes here; on a bill they appear as
// one-tap suggestions that fill size, HSN and rate automatically.

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { actionFields } from "../fields";
import { api, type ApiResponse } from "../api";
import { paiseToDisplay, parseRupeesToPaise, sizeLabel } from "../lib/money";
import { inputCls, labelCls } from "./BillEditor";
import { withTimeout } from "../lib/timeout";

const FIELDS = actionFields<typeof Actions>();

export type SizeRow = ApiResponse<typeof api, "listSizes">["sizes"][number];

interface SizeFormState {
  id?: number;
  l: string;
  w: string;
  h: string;
  hsn: string;
  rateText: string;
}

function rateTextOf(ratePaise: number): string {
  if (ratePaise <= 0) return "";
  return ratePaise % 100 === 0
    ? String(ratePaise / 100)
    : (ratePaise / 100).toFixed(2);
}

function SizeForm({
  initial,
  onDone,
}: {
  initial: SizeFormState;
  onDone: () => void;
}) {
  const [form, setForm] = useState(initial);
  const [error, setError] = useState("");
  const queryClient = useQueryClient();
  const set = (patch: Partial<SizeFormState>) => setForm((f) => ({ ...f, ...patch }));

  const save = useMutation({
    mutationFn: async () =>
      await withTimeout(
        () =>
          api.saveSize({
            id: form.id,
            l: form.l.trim(),
            w: form.w.trim(),
            h: form.h.trim(),
            hsn: form.hsn.trim() || "4415",
            ratePaise: parseRupeesToPaise(form.rateText) ?? 0,
          }),
        30_000,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sizes"] });
      onDone();
    },
    onError: (e) =>
      setError(e instanceof Error ? e.message : "Could not save. Please try again."),
  });

  const trySave = () => {
    if (!form.l.trim() || !form.w.trim() || !form.h.trim()) {
      setError("Please fill Length, Width and Height.");
      return;
    }
    if (form.rateText.trim() && parseRupeesToPaise(form.rateText) === null) {
      setError("Rate is not a correct amount.");
      return;
    }
    setError("");
    save.mutate();
  };

  return (
    <div>
      <span className={labelCls}>Size (Length x Width x Height)</span>
      <div className="flex items-center gap-1.5">
        <input
          aria-label="Length"
          {...FIELDS.saveSize.l}
          className={inputCls}
          inputMode="numeric"
          placeholder="1000"
          value={form.l}
          onChange={(e) => set({ l: e.target.value })}
        />
        <span aria-hidden="true" className="text-[var(--dim)]">x</span>
        <input
          aria-label="Width"
          {...FIELDS.saveSize.w}
          className={inputCls}
          inputMode="numeric"
          placeholder="1200"
          value={form.w}
          onChange={(e) => set({ w: e.target.value })}
        />
        <span aria-hidden="true" className="text-[var(--dim)]">x</span>
        <input
          aria-label="Height"
          {...FIELDS.saveSize.h}
          className={inputCls}
          inputMode="numeric"
          placeholder="150"
          value={form.h}
          onChange={(e) => set({ h: e.target.value })}
        />
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <div>
          <label className={labelCls} htmlFor="size-hsn">HSN</label>
          <input
            id="size-hsn"
            {...FIELDS.saveSize.hsn}
            className={inputCls}
            inputMode="numeric"
            value={form.hsn}
            onChange={(e) => set({ hsn: e.target.value })}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="size-rate">Rate ₹ (per piece)</label>
          <input
            id="size-rate"
            className={inputCls}
            inputMode="decimal"
            placeholder="515"
            value={form.rateText}
            onChange={(e) => set({ rateText: e.target.value })}
          />
        </div>
      </div>
      {error && <p className="mt-2 text-sm font-medium text-red-600">{error}</p>}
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
          onClick={trySave}
        >
          {save.isPending ? "Saving…" : form.id ? "Save changes" : "Save size"}
        </button>
      </div>
    </div>
  );
}

export function SizesScreen({
  sizes,
  defaultHsn,
}: {
  sizes: SizeRow[];
  defaultHsn: string;
}) {
  const [form, setForm] = useState<SizeFormState | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const queryClient = useQueryClient();

  const del = useMutation({
    mutationFn: async (id: number) => await withTimeout(() => api.deleteSize({ id }), 30_000),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["sizes"] });
      setConfirmDeleteId(null);
    },
    onError: () => setConfirmDeleteId(null),
  });

  if (form) {
    return (
      <div>
        <h2 className="mb-3 text-lg font-semibold text-[var(--text)]">
          {form.id ? "Edit size" : "Add size"}
        </h2>
        <SizeForm initial={form} onDone={() => setForm(null)} />
      </div>
    );
  }

  return (
    <div>
      <button
        type="button"
        className="min-h-12 w-full rounded-lg bg-[var(--accent)] px-4 py-3 text-base font-bold text-white"
        onClick={() =>
          setForm({ l: "", w: "", h: "", hsn: defaultHsn, rateText: "" })
        }
      >
        + Add size
      </button>

      {sizes.length === 0 && (
        <p className="mt-6 text-center text-[var(--dim)]">
          No sizes saved yet. Sizes you use on bills are saved here on their
          own, and you can also add them yourself.
        </p>
      )}

      <ul className="mt-3 space-y-3">
        {sizes.map((s) => (
          <li
            key={s.id}
            className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="text-lg font-semibold text-[var(--text)]">
                  {sizeLabel(s)}
                </div>
                <div className="text-sm text-[var(--dim)]">
                  HSN {s.hsn}
                  {s.ratePaise > 0 ? ` · Rate ₹${paiseToDisplay(s.ratePaise)}` : " · No rate saved"}
                  {s.uses > 0 ? ` · Used ${s.uses} ${s.uses === 1 ? "time" : "times"}` : ""}
                </div>
              </div>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button
                type="button"
                className="min-h-11 rounded-lg border border-[var(--border)] px-3 py-2 text-base font-semibold text-[var(--text)]"
                onClick={() =>
                  setForm({
                    id: s.id,
                    l: s.l,
                    w: s.w,
                    h: s.h,
                    hsn: s.hsn,
                    rateText: rateTextOf(s.ratePaise),
                  })
                }
              >
                Edit
              </button>
              {confirmDeleteId === s.id ? (
                <button
                  type="button"
                  disabled={del.isPending}
                  className="min-h-11 rounded-lg bg-red-600 px-3 py-2 text-base font-semibold text-white disabled:opacity-60"
                  onClick={() => del.mutate(s.id)}
                >
                  Tap again to delete
                </button>
              ) : (
                <button
                  type="button"
                  className="min-h-11 rounded-lg border border-red-300 px-3 py-2 text-base font-semibold text-red-600"
                  onClick={() => setConfirmDeleteId(s.id)}
                >
                  Delete
                </button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {del.isError && (
        <p className="mt-2 text-sm font-medium text-red-600">
          {del.error instanceof Error ? del.error.message : "Could not delete. Please try again."}
        </p>
      )}
    </div>
  );
}
