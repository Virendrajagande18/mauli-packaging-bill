// Standalone client API for the Render build: same {action, args} ->
// {data} | {error} POST protocol as the Muse app, plain fetch, no SDK.

export interface ActionsShape {
  getSettings: { settings: Settings };
  updateSettings: { settings: Settings };
  listCompanies: { companies: Company[] };
  saveCompany: { company: Company };
  listSizes: { sizes: Size[] };
  saveSize: { size: Size };
  saveBill: { bill: Bill };
  listParts: { parts: Part[] };
  savePart: { part: Part };
  listBills: { bills: Array<Pick<Bill, "id" | "billType" | "invoiceNo" | "invoiceDate" | "companyId" | "companyName" | "gstRateBps" | "state" | "subTotalPaise" | "taxPaise" | "grandTotalPaise">>; count: number };
  getBill: { bill: Bill };
}
export type ApiResponse<_TApi, TName extends keyof ActionsShape> = ActionsShape[TName];

// The method shapes the UI uses, mirroring server/src/actions.ts responses.
export interface BillItem { l: string; w: string; h: string; desc: string; hsn: string; qty: number; ratePaise: number }
export interface Part { id: number; desc: string; hsn: string; ratePaise: number; uses: number }
export interface Bill {
  id: number; billType: "PACKING" | "PARTS"; invoiceNo: number; invoiceDate: string; challanNo: string; challanDate: string;
  poNo: string; poDate: string; companyId: number | null; companyName: string; address: string;
  gstin: string; codeNo: string; panNo: string; phone: string; state: "MH" | "OTHER";
  gstRateBps: number; items: BillItem[]; forwardingPaise: number; subTotalPaise: number;
  cgstPaise: number; sgstPaise: number; igstPaise: number; taxPaise: number;
  grandTotalPaise: number; createdAt: number; updatedAt: number;
}
export interface Company {
  id: number; name: string; address: string; gstin: string; codeNo: string; panNo: string;
  phone: string; state: "MH" | "OTHER"; gstRateBps: number;
}
export interface Size { id: number; l: string; w: string; h: string; hsn: string; ratePaise: number; uses: number }
export interface Settings {
  companyName: string; tagline: string; addressLine: string; propName: string; propPhone: string;
  gstin: string; terms: string; declaration: string; defaultHsn: string; defaultGstRateBps: number;
  nextInvoiceNo: number; retentionMonths: number; lastBackupAt: number; lastBackupFile: string;
  backupFolderName: string; backupFolderId: string;
}

async function call(action: string, args: unknown): Promise<any> {
  const res = await fetch("./actions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, args: args ?? {} }),
  });
  const body = (await res.json()) as { data?: unknown; error?: string };
  if (!res.ok || body.error) throw new Error(body.error ?? "Something went wrong. Please try again.");
  return body.data;
}

export const api = {
  getSettings: (args: Record<string, never>) => call("getSettings", args) as Promise<{ settings: Settings }>,
  updateSettings: (args: { settings: Omit<Settings, "lastBackupAt" | "lastBackupFile" | "backupFolderName" | "backupFolderId"> }) =>
    call("updateSettings", args) as Promise<{ settings: Settings }>,
  listCompanies: (args: Record<string, never>) => call("listCompanies", args) as Promise<{ companies: Company[] }>,
  saveCompany: (args: Record<string, unknown>) => call("saveCompany", args) as Promise<{ company: Company }>,
  deleteCompany: (args: { id: number }) => call("deleteCompany", args) as Promise<{ ok: true }>,
  listSizes: (args: Record<string, never>) => call("listSizes", args) as Promise<{ sizes: Size[] }>,
  saveSize: (args: Record<string, unknown>) => call("saveSize", args) as Promise<{ size: Size }>,
  deleteSize: (args: { id: number }) => call("deleteSize", args) as Promise<{ ok: true }>,
  saveBill: (args: Record<string, unknown>) => call("saveBill", args) as Promise<{ bill: Bill }>,
  listBills: (args: Record<string, unknown>) =>
    call("listBills", args) as Promise<{ bills: Array<Pick<Bill, "id" | "billType" | "invoiceNo" | "invoiceDate" | "companyId" | "companyName" | "gstRateBps" | "state" | "subTotalPaise" | "taxPaise" | "grandTotalPaise">>; count: number }>,
  listParts: (args: Record<string, never>) => call("listParts", args) as Promise<{ parts: Part[] }>,
  savePart: (args: Record<string, unknown>) => call("savePart", args) as Promise<{ part: Part }>,
  deletePart: (args: { id: number }) => call("deletePart", args) as Promise<{ ok: true }>,
  getBill: (args: { id: number }) => call("getBill", args) as Promise<{ bill: Bill }>,
  deleteBill: (args: { id: number }) => call("deleteBill", args) as Promise<{ ok: true }>,
  getInsights: (args: { today: string; month: string }) => call("getInsights", args) as Promise<any>,
  getBackupStatus: (args: Record<string, never>) => call("getBackupStatus", args) as Promise<{ status: any }>,
  updateBackupFolder: (args: { folderName: string; folderId?: string }) =>
    call("updateBackupFolder", args) as Promise<{ backupFolderName: string; backupFolderId: string }>,
  listDriveFolders: (args: Record<string, never>) =>
    call("listDriveFolders", args) as Promise<{ folders: Array<{ folderId: string; folderName: string }> }>,
  getDriveAccount: (args: Record<string, never>) =>
    call("getDriveAccount", args) as Promise<{ connected: boolean; displayName: string; emailAddress: string; disconnectUrl: string }>,
  runDriveBackup: (args: Record<string, never>) =>
    call("runDriveBackup", args) as Promise<{ fileName: string; folderName: string; billsBackedUp: number; billsCleared: number; backedUpAt: number }>,
  listDriveBackups: (args: Record<string, never>) =>
    call("listDriveBackups", args) as Promise<{ folderName: string; folderId: string; files: Array<{ fileId: string; fileName: string; createdTime: string }> }>,
  restoreDriveBackup: (args: { fileId: string }) =>
    call("restoreDriveBackup", args) as Promise<{ fileName: string; billsRestored: number; companiesRestored: number; sizesRestored: number; grandTotalPaise: number }>,
};
