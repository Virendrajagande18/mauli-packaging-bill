// Settings: everything printed on the bill can be changed here — company
// name, tag line, address, proprietor, GST number, terms, declaration —
// plus the standard HSN, standard GST rate, next bill number, and the
// Google Drive backup section (account, folder picker, Backup now,
// restore file picker).
//
// Every Drive button runs with a hard time limit: if Drive or the
// connection stalls, the button always comes back with a plain message
// instead of sitting on "Backing up…" / "Saving…" / "Reading Drive…"
// forever.

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { actionFields } from "../fields";
import { api, type ApiResponse } from "../api";
import { bpsToPercentLabel, paiseToDisplay, parsePercentToBps, sizeLabel } from "../lib/money";
import { Toggle, inputCls, labelCls } from "./BillEditor";
import { withTimeout } from "../lib/timeout";

const FIELDS = actionFields<typeof Actions>();

type Settings = ApiResponse<typeof api, "getSettings">["settings"];
type DriveFile = { fileId: string; fileName: string; createdTime: string };
type DriveFolder = { folderId: string; folderName: string };

function whenText(ms: number): string {
  return new Date(ms).toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function SettingsScreen({ settings }: { settings: Settings }) {
  const [form, setForm] = useState<Settings>(settings);
  const [savedMsg, setSavedMsg] = useState("");
  const [error, setError] = useState("");
  const [customGst, setCustomGst] = useState("");
  const [backupMsg, setBackupMsg] = useState("");
  const [backupError, setBackupError] = useState("");
  const [folderInput, setFolderInput] = useState("");
  const [folderMsg, setFolderMsg] = useState("");
  const [folderError, setFolderError] = useState("");
  const [folderList, setFolderList] = useState<DriveFolder[] | null>(null);
  const [restoreFiles, setRestoreFiles] = useState<DriveFile[] | null>(null);
  const [selectedFile, setSelectedFile] = useState<DriveFile | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [restoreMsg, setRestoreMsg] = useState("");
  const [restoreError, setRestoreError] = useState("");
  const queryClient = useQueryClient();

  const backupStatus = useQuery({
    queryKey: ["backupStatus"],
    queryFn: () => withTimeout(() => api.getBackupStatus({}), 30_000),
    retry: false,
  });

  const driveAccount = useQuery({
    queryKey: ["driveAccount"],
    queryFn: () => withTimeout(() => api.getDriveAccount({}), 45_000),
    retry: false,
  });

  const backupNow = useMutation({
    mutationFn: async () => await withTimeout(() => api.runDriveBackup({}), 100_000),
    onSuccess: (r) => {
      queryClient.invalidateQueries();
      setBackupError("");
      setBackupMsg(
        `Backup saved to the “${r.folderName}” folder in Google Drive — ${r.billsBackedUp} bill${r.billsBackedUp === 1 ? "" : "s"} saved.` +
          (r.billsCleared > 0
            ? ` ${r.billsCleared} old bill${r.billsCleared === 1 ? "" : "s"} removed from the app (safe in the backup).`
            : ""),
      );
    },
    onError: (e) =>
      setBackupError(
        e instanceof Error ? e.message : "Backup failed. Nothing was removed. Please try again.",
      ),
  });

  const saveFolder = useMutation({
    mutationFn: async (choice: { folderName: string; folderId: string }) =>
      await withTimeout(() => api.updateBackupFolder(choice), 30_000),
    onSuccess: (r) => {
      queryClient.invalidateQueries();
      setFolderError("");
      setFolderInput("");
      setFolderList(null);
      setRestoreFiles(null);
      setSelectedFile(null);
      setConfirmRestore(false);
      setFolderMsg(`Backups will now save to the “${r.backupFolderName}” folder in Google Drive.`);
    },
    onError: (e) =>
      setFolderError(e instanceof Error ? e.message : "Could not save the folder. Please try again."),
  });

  const listFolders = useMutation({
    mutationFn: async () => await withTimeout(() => api.listDriveFolders({}), 45_000),
    onSuccess: (r) => {
      setFolderError("");
      setFolderList(r.folders);
      if (r.folders.length === 0) {
        setFolderError("No folders found in this Google Drive. Type a folder name below and it will be made for you.");
      }
    },
    onError: (e) =>
      setFolderError(e instanceof Error ? e.message : "Could not read the folders in Google Drive. Please try again."),
  });

  const listBackups = useMutation({
    mutationFn: async () => await withTimeout(() => api.listDriveBackups({}), 45_000),
    onSuccess: (r) => {
      setRestoreError("");
      setSelectedFile(null);
      setConfirmRestore(false);
      setRestoreFiles(r.files);
      if (r.files.length === 0) {
        setRestoreError(`No backup files found in the “${r.folderName}” folder yet. Run Backup now first.`);
      }
    },
    onError: (e) =>
      setRestoreError(e instanceof Error ? e.message : "Could not read the backup folder. Please try again."),
  });

  const restore = useMutation({
    mutationFn: async (fileId: string) =>
      await withTimeout(() => api.restoreDriveBackup({ fileId }), 100_000),
    onSuccess: (r) => {
      queryClient.invalidateQueries();
      setRestoreError("");
      setRestoreFiles(null);
      setSelectedFile(null);
      setConfirmRestore(false);
      setRestoreMsg(
        `Restored from ${r.fileName} — ${r.billsRestored} bill${r.billsRestored === 1 ? "" : "s"} and ${r.companiesRestored} compan${r.companiesRestored === 1 ? "y" : "ies"} brought back, exactly as in the backup.`,
      );
    },
    onError: (e) =>
      setRestoreError(e instanceof Error ? e.message : "Restore failed. Nothing was changed. Please try again."),
  });

  const set = (patch: Partial<Settings>) => {
    setForm((f) => ({ ...f, ...patch }));
    setSavedMsg("");
  };

  const sizes = useQuery({
    queryKey: ["sizes"],
    queryFn: () => withTimeout(() => api.listSizes({}), 30_000),
  });

  const save = useMutation({
    mutationFn: async () => await withTimeout(() => api.updateSettings({ settings: form }), 30_000),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["settings"] });
      setSavedMsg("Saved. New bills will use these details.");
      setError("");
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not save. Please try again."),
  });

  const deleteSize = useMutation({
    mutationFn: async (id: number) => await withTimeout(() => api.deleteSize({ id }), 30_000),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["sizes"] }),
    onError: (e) =>
      setError(e instanceof Error ? e.message : "Could not delete that size. Please try again."),
  });

  const isCustom = form.defaultGstRateBps !== 500 && form.defaultGstRateBps !== 1800;
  const folderBusy = saveFolder.isPending || listFolders.isPending;
  const driveBusy =
    backupNow.isPending || restore.isPending || listBackups.isPending || folderBusy;

  return (
    <div>
      <h2 className="text-lg font-semibold text-[var(--text)]">On the bill top</h2>
      <div className="mt-2 space-y-3">
        <div>
          <label className={labelCls} htmlFor="set-name">Company name</label>
          <input
            id="set-name"
            {...FIELDS.updateSettings.settings.companyName}
            className={inputCls}
            value={form.companyName}
            onChange={(e) => set({ companyName: e.target.value })}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="set-tagline">Line below the name</label>
          <input
            id="set-tagline"
            {...FIELDS.updateSettings.settings.tagline}
            className={inputCls}
            value={form.tagline}
            onChange={(e) => set({ tagline: e.target.value })}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="set-address">Address line</label>
          <input
            id="set-address"
            {...FIELDS.updateSettings.settings.addressLine}
            className={inputCls}
            value={form.addressLine}
            onChange={(e) => set({ addressLine: e.target.value })}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={labelCls} htmlFor="set-prop">Proprietor name</label>
            <input
              id="set-prop"
              {...FIELDS.updateSettings.settings.propName}
              className={inputCls}
              value={form.propName}
              onChange={(e) => set({ propName: e.target.value })}
            />
          </div>
          <div>
            <label className={labelCls} htmlFor="set-phone">Proprietor phone</label>
            <input
              id="set-phone"
              {...FIELDS.updateSettings.settings.propPhone}
              type="tel"
              className={inputCls}
              value={form.propPhone}
              onChange={(e) => set({ propPhone: e.target.value })}
            />
          </div>
        </div>
        <div>
          <label className={labelCls} htmlFor="set-gstin">Your GST No.</label>
          <input
            id="set-gstin"
            {...FIELDS.updateSettings.settings.gstin}
            className={inputCls}
            value={form.gstin}
            onChange={(e) => set({ gstin: e.target.value })}
          />
        </div>
      </div>

      <h2 className="mt-6 text-lg font-semibold text-[var(--text)]">Standard values for new bills</h2>
      <div className="mt-2 grid grid-cols-2 gap-3">
        <div>
          <label className={labelCls} htmlFor="set-hsn">Standard HSN</label>
          <input
            id="set-hsn"
            {...FIELDS.updateSettings.settings.defaultHsn}
            className={inputCls}
            value={form.defaultHsn}
            onChange={(e) => set({ defaultHsn: e.target.value })}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="set-next">Next bill number</label>
          <input
            id="set-next"
            {...FIELDS.updateSettings.settings.nextInvoiceNo}
            type="number"
            inputMode="numeric"
            className={inputCls}
            value={form.nextInvoiceNo || ""}
            onChange={(e) =>
              set({ nextInvoiceNo: Math.max(0, Math.floor(Number(e.target.value) || 0)) })
            }
          />
        </div>
      </div>
      <div className="mt-3">
        <span className={labelCls}>Standard GST rate</span>
        <Toggle
          ariaLabel="Standard GST rate"
          value={isCustom ? "CUSTOM" : String(form.defaultGstRateBps)}
          onChange={(v) => {
            if (v !== "CUSTOM") set({ defaultGstRateBps: Number(v) });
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
              aria-label="Custom standard GST percent"
              className={inputCls}
              inputMode="decimal"
              placeholder="e.g. 12"
              value={customGst || bpsToPercentLabel(form.defaultGstRateBps)}
              onChange={(e) => {
                setCustomGst(e.target.value);
                const bps = parsePercentToBps(e.target.value);
                if (bps !== null) set({ defaultGstRateBps: bps });
              }}
            />
            <span className="text-base text-[var(--dim)]">%</span>
          </div>
        )}
      </div>

      <h2 className="mt-6 text-lg font-semibold text-[var(--text)]">Bill wording</h2>
      <div className="mt-2 space-y-3">
        <div>
          <label className={labelCls} htmlFor="set-terms">Terms &amp; Delivery (one line each)</label>
          <textarea
            id="set-terms"
            {...FIELDS.updateSettings.settings.terms}
            className={inputCls}
            rows={4}
            value={form.terms}
            onChange={(e) => set({ terms: e.target.value })}
          />
        </div>
        <div>
          <label className={labelCls} htmlFor="set-decl">Declaration (small print at the bottom)</label>
          <textarea
            id="set-decl"
            {...FIELDS.updateSettings.settings.declaration}
            className={inputCls}
            rows={5}
            value={form.declaration}
            onChange={(e) => set({ declaration: e.target.value })}
          />
        </div>
      </div>

      <h2 className="mt-6 text-lg font-semibold text-[var(--text)]">Old bills</h2>
      <div className="mt-2">
        <span className={labelCls}>Keep bills in the app for</span>
        <Toggle
          ariaLabel="Keep bills for"
          value={String(form.retentionMonths)}
          onChange={(v) => set({ retentionMonths: Number(v) })}
          options={[
            { value: "3", label: "3 months" },
            { value: "6", label: "6 months" },
            { value: "0", label: "Always" },
          ]}
        />
        <p className="mt-2 text-sm text-[var(--dim)]">
          Older bills are removed from the app to keep it light — only after they are saved in the
          Google Drive backup below. Companies and sizes are never removed.
        </p>
      </div>

      {error && <p className="mt-3 text-sm font-medium text-red-600">{error}</p>}
      {savedMsg && <p className="mt-3 text-sm font-medium text-[var(--accent)]">{savedMsg}</p>}
      <button
        type="button"
        disabled={save.isPending}
        className="mt-4 min-h-12 w-full rounded-lg bg-[var(--accent)] px-4 py-3 text-lg font-bold text-white disabled:opacity-60"
        onClick={() => {
          if (!form.companyName.trim()) {
            setError("Company name is needed.");
            return;
          }
          if (form.nextInvoiceNo < 1) {
            setError("Next bill number must be 1 or more.");
            return;
          }
          save.mutate();
        }}
      >
        {save.isPending ? "Saving…" : "Save settings"}
      </button>

      <h2 className="mt-8 text-lg font-semibold text-[var(--text)]">Google Drive backup</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Every night at about 11 pm, all bills, companies, sizes and settings are saved to your
        Google Drive backup folder. Old bills are removed from the app only after a backup has
        them — if a backup fails, nothing is removed.
      </p>

      {driveAccount.isPending && (
        <p className="mt-2 text-base text-[var(--dim)]">Checking the connected Google Drive…</p>
      )}
      {driveAccount.data?.connected && (
        <div className="mt-2">
          <p className="text-base text-[var(--text)]">
            Backups go to the Google Drive of{" "}
            <span className="font-bold">
              {driveAccount.data.displayName || driveAccount.data.emailAddress}
            </span>
            {driveAccount.data.displayName && driveAccount.data.emailAddress
              ? ` (${driveAccount.data.emailAddress})`
              : ""}
            .
          </p>
          {driveAccount.data.disconnectUrl && (
            <p className="mt-1 text-sm text-[var(--dim)]">
              Only one Google account can be connected at a time. To use a different Drive,{" "}
              <a
                className="font-medium text-[var(--accent)] underline"
                href={driveAccount.data.disconnectUrl}
                target="_blank"
                rel="noreferrer"
              >
                disconnect this Google Drive
              </a>{" "}
              first, then connect the other account and come back here.
            </p>
          )}
        </div>
      )}
      {driveAccount.data && !driveAccount.data.connected && (
        <p className="mt-2 text-base font-medium text-red-600">
          Google Drive is not connected, so backup cannot run. Connect Google Drive, then try again.
        </p>
      )}
      {driveAccount.isError && (
        <p className="mt-2 text-sm text-[var(--dim)]">
          Could not check the connected Google Drive just now.
        </p>
      )}

      <p className="mt-3 text-base text-[var(--text)]">
        Backup folder: <span className="font-bold">“{settings.backupFolderName}”</span>
      </p>
      {backupStatus.data && (
        <p className="mt-1 text-base text-[var(--text)]">
          {backupStatus.data.status.lastBackupAt > 0 ? (
            <>
              Last backup: {whenText(backupStatus.data.status.lastBackupAt)} — saved to Drive
              {backupStatus.data.status.lastBackupFile
                ? ` (${backupStatus.data.status.lastBackupFile})`
                : ""}
              {backupStatus.data.status.oldBills > 0 &&
              backupStatus.data.status.retentionMonths > 0
                ? ` · ${backupStatus.data.status.oldBills} old bill${backupStatus.data.status.oldBills === 1 ? "" : "s"} will be removed after the next backup`
                : ""}
            </>
          ) : (
            "No backup yet — the first one runs automatically tonight, or tap Backup now."
          )}
        </p>
      )}
      {backupStatus.isError && (
        <p className="mt-2 text-sm text-[var(--dim)]">Could not check backup status.</p>
      )}
      {backupError && <p className="mt-2 text-sm font-medium text-red-600">{backupError}</p>}
      {backupMsg && <p className="mt-2 text-sm font-medium text-[var(--accent)]">{backupMsg}</p>}
      <button
        type="button"
        disabled={driveBusy}
        className="mt-3 min-h-12 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-lg font-bold text-[var(--text)] disabled:opacity-60"
        onClick={() => {
          setBackupMsg("");
          setBackupError("");
          backupNow.mutate();
        }}
      >
        {backupNow.isPending ? "Backing up…" : "Backup now"}
      </button>

      <h3 className="mt-6 text-base font-semibold text-[var(--text)]">Choose the backup folder</h3>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Pick a folder from your Google Drive, or type a new folder name below — a typed folder
        will be made for you at the next backup.
      </p>
      {folderList === null ? (
        <button
          type="button"
          disabled={driveBusy}
          className="mt-3 min-h-12 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-lg font-bold text-[var(--text)] disabled:opacity-60"
          onClick={() => {
            setFolderMsg("");
            setFolderError("");
            listFolders.mutate();
          }}
        >
          {listFolders.isPending ? "Reading Drive…" : "Choose a folder from Drive"}
        </button>
      ) : (
        <div className="mt-3">
          <ul className="max-h-72 divide-y divide-[var(--border)] overflow-y-auto rounded-lg border border-[var(--border)]">
            {folderList.map((f) => {
              const isCurrent =
                settings.backupFolderId !== ""
                  ? f.folderId === settings.backupFolderId
                  : f.folderName === settings.backupFolderName;
              return (
                <li key={f.folderId}>
                  <button
                    type="button"
                    disabled={driveBusy}
                    className="flex min-h-12 w-full items-center justify-between px-3 py-2 text-left disabled:opacity-60"
                    onClick={() => saveFolder.mutate({ folderName: f.folderName, folderId: f.folderId })}
                  >
                    <span className="text-base font-medium text-[var(--text)]">{f.folderName}</span>
                    {isCurrent && (
                      <span className="text-sm font-medium text-[var(--accent)]">Using now</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            disabled={driveBusy}
            className="mt-2 min-h-11 px-2 text-base font-medium text-[var(--accent)]"
            onClick={() => setFolderList(null)}
          >
            Close folder list
          </button>
        </div>
      )}
      <div className="mt-2 flex gap-2">
        <input
          aria-label="New Google Drive backup folder name"
          {...FIELDS.updateBackupFolder.folderName}
          className={inputCls}
          placeholder="Or type a folder name"
          value={folderInput}
          onChange={(e) => {
            setFolderInput(e.target.value);
            setFolderMsg("");
            setFolderError("");
          }}
        />
        <button
          type="button"
          disabled={driveBusy}
          className="min-h-12 shrink-0 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-base font-bold text-[var(--text)] disabled:opacity-60"
          onClick={() => saveFolder.mutate({ folderName: folderInput.trim(), folderId: "" })}
        >
          {saveFolder.isPending ? "Saving…" : "Use this folder"}
        </button>
      </div>
      {folderError && <p className="mt-2 text-sm font-medium text-red-600">{folderError}</p>}
      {folderMsg && <p className="mt-2 text-sm font-medium text-[var(--accent)]">{folderMsg}</p>}

      <h3 className="mt-6 text-base font-semibold text-[var(--text)]">Restore from a backup</h3>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Bring back bills, companies, sizes and settings from a backup file in the “
        {settings.backupFolderName}” folder. Restoring replaces everything in the app with
        that backup — exactly as it was saved, nothing doubled, nothing lost.
      </p>
      {restoreError && <p className="mt-2 text-sm font-medium text-red-600">{restoreError}</p>}
      {restoreMsg && <p className="mt-2 text-sm font-medium text-[var(--accent)]">{restoreMsg}</p>}
      {restoreFiles === null ? (
        <button
          type="button"
          disabled={driveBusy}
          className="mt-3 min-h-12 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-lg font-bold text-[var(--text)] disabled:opacity-60"
          onClick={() => {
            setRestoreMsg("");
            setRestoreError("");
            listBackups.mutate();
          }}
        >
          {listBackups.isPending ? "Reading Drive…" : "Choose a backup file"}
        </button>
      ) : (
        <div className="mt-3">
          <ul className="max-h-72 divide-y divide-[var(--border)] overflow-y-auto rounded-lg border border-[var(--border)]">
            {restoreFiles.map((f) => {
              const isSelected = selectedFile?.fileId === f.fileId;
              return (
                <li key={f.fileId}>
                  <button
                    type="button"
                    disabled={driveBusy}
                    aria-pressed={isSelected}
                    className={`min-h-12 w-full px-3 py-2 text-left disabled:opacity-60 ${
                      isSelected ? "bg-[var(--accent)] text-white" : "text-[var(--text)]"
                    }`}
                    onClick={() => {
                      setSelectedFile(f);
                      setConfirmRestore(false);
                      setRestoreError("");
                    }}
                  >
                    <span className="block text-base font-medium">{f.fileName}</span>
                    <span className={`block text-sm ${isSelected ? "text-white" : "text-[var(--dim)]"}`}>
                      {f.createdTime
                        ? `Saved ${whenText(new Date(f.createdTime).getTime())}`
                        : "Backup file"}
                      {isSelected ? " · Selected" : ""}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            disabled={driveBusy || !selectedFile}
            className={`mt-2 min-h-12 w-full rounded-lg px-4 py-3 text-lg font-bold text-white disabled:opacity-60 ${
              confirmRestore ? "bg-red-600" : "bg-[var(--accent)]"
            }`}
            onClick={() => {
              if (!selectedFile) return;
              if (!confirmRestore) {
                setConfirmRestore(true);
                return;
              }
              restore.mutate(selectedFile.fileId);
            }}
          >
            {restore.isPending
              ? "Restoring…"
              : confirmRestore
                ? "Tap again to restore — this replaces all bills and companies in the app"
                : selectedFile
                  ? `Restore ${selectedFile.fileName}`
                  : "First tap a backup file above"}
          </button>
          <button
            type="button"
            disabled={driveBusy}
            className="mt-1 min-h-11 px-2 text-base font-medium text-[var(--accent)]"
            onClick={() => {
              setRestoreFiles(null);
              setSelectedFile(null);
              setConfirmRestore(false);
            }}
          >
            Close file list
          </button>
        </div>
      )}

      <h2 className="mt-8 text-lg font-semibold text-[var(--text)]">Saved sizes</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        These come up on their own when you type a size on a bill. Delete any you do not want.
      </p>
      {sizes.isPending && <p className="mt-2 text-[var(--dim)]">Loading…</p>}
      {sizes.data && sizes.data.sizes.length === 0 && (
        <p className="mt-2 text-[var(--dim)]">No sizes saved yet. Sizes from your bills will come here.</p>
      )}
      <ul className="mt-2 divide-y divide-[var(--border)]">
        {sizes.data?.sizes.map((s) => (
          <li key={s.id} className="flex min-h-12 items-center justify-between py-1.5">
            <span className="text-base text-[var(--text)]">
              {sizeLabel(s)}
              <span className="ml-2 text-sm text-[var(--dim)]">
                HSN {s.hsn}
                {s.ratePaise > 0 ? ` · Rate ₹${paiseToDisplay(s.ratePaise)}` : ""}
              </span>
            </span>
            <button
              type="button"
              aria-label={`Delete size ${sizeLabel(s)}`}
              disabled={deleteSize.isPending}
              className="min-h-9 px-2 text-base font-medium text-red-600 disabled:opacity-60"
              onClick={() => deleteSize.mutate(s.id)}
            >
              {deleteSize.isPending ? "Deleting…" : "Delete"}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
