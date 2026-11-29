// Privileged contracts for the standalone (Render) build of Mauli
// Packaging Bill. In the Muse app these call the Google Drive connector
// on the host. A plain Render server has no Drive connector, so:
//  - getDriveAccount answers "not connected" (Settings shows that plainly),
//  - listDriveFolders answers an empty list,
//  - backup / restore calls fail with one plain sentence — never a hang,
//    never fake success. Bills in this copy live in its own database
//    (Turso when TURSO_DATABASE_URL is set, else a local file).

import { definePrivilegedContracts, definePrivilegedHandlers, z } from "./sdk-shim.ts";

const NOT_ON_RENDER =
  "Google Drive backup works in the main Mauli app only. This Render test copy keeps its bills in its own database.";

export const privileged = definePrivilegedContracts({
  uploadBackupToDrive: {
    request: z.object({
      fileName: z.string(),
      folderName: z.string(),
      folderId: z.string().default(""),
      content: z.string(),
    }),
    response: z.object({
      fileId: z.string(),
      fileName: z.string(),
      folderId: z.string(),
      folderName: z.string(),
    }),
    timeoutMs: 5000,
  },
  listDriveBackups: {
    request: z.object({ folderName: z.string(), folderId: z.string().default("") }),
    response: z.object({
      folderId: z.string(),
      folderName: z.string(),
      files: z.array(z.object({ fileId: z.string(), fileName: z.string(), createdTime: z.string() })),
    }),
    timeoutMs: 5000,
  },
  downloadDriveBackup: {
    request: z.object({ fileId: z.string() }),
    response: z.object({ fileName: z.string(), content: z.string() }),
    timeoutMs: 5000,
  },
  listDriveFolders: {
    request: z.object({}),
    response: z.object({
      folders: z.array(z.object({ folderId: z.string(), folderName: z.string() })),
    }),
    timeoutMs: 5000,
  },
  getDriveAccount: {
    request: z.object({}),
    response: z.object({
      connected: z.boolean(),
      displayName: z.string(),
      emailAddress: z.string(),
      disconnectUrl: z.string(),
    }),
    timeoutMs: 5000,
  },
});

export const privilegedHandlers = definePrivilegedHandlers(privileged, {
  uploadBackupToDrive() {
    throw new Error(NOT_ON_RENDER);
  },
  listDriveBackups(args: { folderName: string }) {
    return { folderId: "", folderName: args.folderName, files: [] };
  },
  downloadDriveBackup() {
    throw new Error(NOT_ON_RENDER);
  },
  listDriveFolders() {
    return { folders: [] };
  },
  getDriveAccount() {
    return { connected: false, displayName: "", emailAddress: "", disconnectUrl: "" };
  },
});
