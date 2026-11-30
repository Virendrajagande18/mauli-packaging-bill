// Standalone server for Mauli Packaging Bill (Render).
//
// Serves the same React client and the same actions as the Muse app:
//  - POST /actions  {action, args} -> {data} | {error}   (the web UI)
//  - GET  /health   -> {ok:true}
//  - GET  /*        -> the built client (client-dist)
//
// Database: Turso (libSQL) when TURSO_DATABASE_URL is set — bills then
// survive Render sleeps, restarts and redeploys. Without it the server
// uses a local SQLite file (./data/mauli.db): fine for a quick test,
// but Render's free tier wipes local files on redeploy, so set the
// Turso variables in the Render dashboard for a copy that keeps bills.

import { Database } from "bun:sqlite";
import { createClient, type Client } from "@libsql/client";
import { drizzle as drizzleBun } from "drizzle-orm/bun-sqlite";
import { drizzle as drizzleLibsql } from "drizzle-orm/libsql";
import { mkdirSync } from "node:fs";
import { Actions } from "./src/actions";
import * as schema from "./src/schema";
import { privilegedHandlers } from "./src/privileged";

const PORT = Number(process.env.PORT ?? 3000);
const CLIENT_DIR = "./client-dist";

const CREATE_TABLES = `
CREATE TABLE IF NOT EXISTS companies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, address TEXT NOT NULL DEFAULT '', gstin TEXT NOT NULL DEFAULT '',
  code_no TEXT NOT NULL DEFAULT '', pan_no TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'MH', gst_rate_bps INTEGER NOT NULL DEFAULT 500,
  created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS companies_name_unique ON companies (name COLLATE NOCASE);
CREATE TABLE IF NOT EXISTS bills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  bill_type TEXT NOT NULL DEFAULT 'PACKING',
  invoice_no INTEGER NOT NULL, invoice_date TEXT NOT NULL,
  challan_no TEXT NOT NULL DEFAULT '', challan_date TEXT NOT NULL DEFAULT '',
  po_no TEXT NOT NULL DEFAULT '', po_date TEXT NOT NULL DEFAULT '',
  company_id INTEGER, company_name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '', gstin TEXT NOT NULL DEFAULT '',
  code_no TEXT NOT NULL DEFAULT '', pan_no TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'MH', gst_rate_bps INTEGER NOT NULL DEFAULT 500,
  items TEXT NOT NULL DEFAULT '[]', forwarding_paise INTEGER NOT NULL DEFAULT 0,
  sub_total_paise INTEGER NOT NULL DEFAULT 0, cgst_paise INTEGER NOT NULL DEFAULT 0,
  sgst_paise INTEGER NOT NULL DEFAULT 0, igst_paise INTEGER NOT NULL DEFAULT 0,
  tax_paise INTEGER NOT NULL DEFAULT 0, grand_total_paise INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS bills_invoice_no_unique ON bills (invoice_no);
CREATE INDEX IF NOT EXISTS idx_bills_invoice_no ON bills (invoice_no);
CREATE INDEX IF NOT EXISTS idx_bills_invoice_date ON bills (invoice_date);
CREATE INDEX IF NOT EXISTS idx_bills_company_id ON bills (company_id);
CREATE INDEX IF NOT EXISTS idx_bills_company_name ON bills (company_name);
CREATE TABLE IF NOT EXISTS sizes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  l TEXT NOT NULL, w TEXT NOT NULL, h TEXT NOT NULL, hsn TEXT NOT NULL DEFAULT '4415',
  rate_paise INTEGER NOT NULL DEFAULT 0, uses INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS sizes_key_unique ON sizes (l, w, h, hsn);
CREATE TABLE IF NOT EXISTS parts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  desc TEXT NOT NULL, hsn TEXT NOT NULL DEFAULT '39239090',
  rate_paise INTEGER NOT NULL DEFAULT 0, uses INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);
INSERT INTO parts (desc, hsn, rate_paise, uses, updated_at) SELECT 'Gear Helical- Input 10564509 (PP Flc Box Input Gear Hd Project)', '39239090', 1568, 0, 0 WHERE NOT EXISTS (SELECT 1 FROM parts WHERE desc = 'Gear Helical- Input 10564509 (PP Flc Box Input Gear Hd Project)');
INSERT INTO parts (desc, hsn, rate_paise, uses, updated_at) SELECT 'Gear Helical -Idler 10564505 (PP Flc Box Idler Gear Hd Project)', '39239090', 1279, 0, 0 WHERE NOT EXISTS (SELECT 1 FROM parts WHERE desc = 'Gear Helical -Idler 10564505 (PP Flc Box Idler Gear Hd Project)');
INSERT INTO parts (desc, hsn, rate_paise, uses, updated_at) SELECT 'Gear Helical Output 10564507( PP Flc Box Output Gear HD Project)', '39239090', 1646, 0, 0 WHERE NOT EXISTS (SELECT 1 FROM parts WHERE desc = 'Gear Helical Output 10564507( PP Flc Box Output Gear HD Project)');
INSERT INTO parts (desc, hsn, rate_paise, uses, updated_at) SELECT 'Helical Gear 10587971-065 (PP Flc Box Helical Jupiter', '39239090', 1125, 0, 0 WHERE NOT EXISTS (SELECT 1 FROM parts WHERE desc = 'Helical Gear 10587971-065 (PP Flc Box Helical Jupiter');
INSERT INTO parts (desc, hsn, rate_paise, uses, updated_at) SELECT 'Lay Shaft 10587965- 065 (PP Flc Box L/SHAFT Jupiter)', '39239090', 1050, 0, 0 WHERE NOT EXISTS (SELECT 1 FROM parts WHERE desc = 'Lay Shaft 10587965- 065 (PP Flc Box L/SHAFT Jupiter)');
INSERT INTO parts (desc, hsn, rate_paise, uses, updated_at) SELECT 'Ring gear 10588495-065 (PP Flc Box Ring gear Jupiter)', '39239090', 2962, 0, 0 WHERE NOT EXISTS (SELECT 1 FROM parts WHERE desc = 'Ring gear 10588495-065 (PP Flc Box Ring gear Jupiter)');
INSERT INTO parts (desc, hsn, rate_paise, uses, updated_at) SELECT 'Input Shaft Blank 10587941 & 6351', '39239090', 937, 0, 0 WHERE NOT EXISTS (SELECT 1 FROM parts WHERE desc = 'Input Shaft Blank 10587941 & 6351');
UPDATE parts SET desc = 'Gear Helical- Input 10564509 (PP Flc Box Input Gear Hd Project)' WHERE desc = 'Gear Helical- Input 10564509';
UPDATE parts SET desc = 'Gear Helical -Idler 10564505 (PP Flc Box Idler Gear Hd Project)' WHERE desc = 'Gear Helical -Idler 10564505';
UPDATE parts SET desc = 'Gear Helical Output 10564507( PP Flc Box Output Gear HD Project)' WHERE desc = 'Gear Helical Output 10564507';
UPDATE parts SET desc = 'Helical Gear 10587971-065 (PP Flc Box Helical Jupiter' WHERE desc = 'Helical Gear 10587971-065';
UPDATE parts SET desc = 'Lay Shaft 10587965- 065 (PP Flc Box L/SHAFT Jupiter)' WHERE desc = 'Helical Jupiter Lay Shaft 10587965-065';
UPDATE parts SET desc = 'Ring gear 10588495-065 (PP Flc Box Ring gear Jupiter)' WHERE desc = 'Ring gear 10588495-065';
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY,
  company_name TEXT NOT NULL, tagline TEXT NOT NULL, address_line TEXT NOT NULL,
  prop_name TEXT NOT NULL, prop_phone TEXT NOT NULL, gstin TEXT NOT NULL,
  terms TEXT NOT NULL, declaration TEXT NOT NULL,
  default_hsn TEXT NOT NULL DEFAULT '4415', default_gst_rate_bps INTEGER NOT NULL DEFAULT 500,
  next_invoice_no INTEGER NOT NULL DEFAULT 30,
  retention_months INTEGER NOT NULL DEFAULT 6,
  last_backup_at INTEGER NOT NULL DEFAULT 0, last_backup_file TEXT NOT NULL DEFAULT '',
  backup_folder_name TEXT NOT NULL DEFAULT 'Mauli Packaging Backup',
  backup_folder_id TEXT NOT NULL DEFAULT ''
);
`;

let db: any;
const TURSO_URL = process.env.TURSO_DATABASE_URL?.trim();
if (TURSO_URL) {
  const turso: Client = createClient({
    url: TURSO_URL,
    authToken: process.env.TURSO_AUTH_TOKEN?.trim() || undefined,
  });
  for (const stmt of CREATE_TABLES.split(";")) {
    if (stmt.trim()) await turso.execute(stmt);
  }
  try { await turso.execute("ALTER TABLE bills ADD COLUMN bill_type TEXT NOT NULL DEFAULT 'PACKING'"); } catch { /* column already there */ }
  db = drizzleLibsql(turso, { schema });
  console.log("Database: Turso (bills survive restarts)");
} else {
  mkdirSync("./data", { recursive: true });
  const sqlite = new Database("./data/mauli.db", { create: true });
  sqlite.exec(CREATE_TABLES);
  try { sqlite.exec("ALTER TABLE bills ADD COLUMN bill_type TEXT NOT NULL DEFAULT 'PACKING'"); } catch { /* column already there */ }
  db = drizzleBun(sqlite, { schema });
  console.log("Database: local file ./data/mauli.db (set TURSO_DATABASE_URL on Render to keep bills across redeploys)");
}

const ctx = {
  db: () => db,
  executePrivileged: async (contract: any, args: any) => {
    const fn = (privilegedHandlers as Map<number, (a: any) => any>).get(contract.__contractId);
    if (!fn) throw new Error("Unknown privileged call");
    return fn(args);
  },
  invalidateQueries: () => {},
};

async function callAction(name: string, args: any): Promise<{ data?: any; error?: string }> {
  const def: any = (Actions as any)[name];
  if (!def) return { error: `Unknown action: ${name}` };
  try {
    const parsed = def.request ? def.request.parse(args ?? {}) : (args ?? {});
    const data = await def.handler(ctx, parsed);
    if (def.response) def.response.parse(data);
    return { data };
  } catch (e: any) {
    return { error: e?.message ?? "Action failed." };
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

Bun.serve({
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname;
    if (path === "/health") return json({ ok: true });
    if (path === "/ping") return json({ ok: true, time: Date.now() });
    if (path === "/actions" && req.method === "POST") {
      let body: any;
      try {
        body = await req.json();
      } catch {
        return json({ error: "Bad request." }, 400);
      }
      const result = await callAction(String(body?.action ?? ""), body?.args ?? {});
      return result.error ? json({ error: result.error }, 400) : json(result);
    }
    // Static client: exact file, else index.html (single-page app).
    const rel = path === "/" ? "/index.html" : path;
    let file = Bun.file(CLIENT_DIR + rel);
    if (!(await file.exists())) file = Bun.file(CLIENT_DIR + "/index.html");
    return new Response(file);
  },
});

console.log(`Mauli Packaging Bill (full app) listening on port ${PORT}`);
