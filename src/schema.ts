// Drizzle schema for Mauli Packaging Bill.
//
// Money is stored as integer paise everywhere (exact maths, no floats).
// GST rates are stored as basis points (500 = 5%, 1800 = 18%, 250 = 2.5%).

import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const companies = sqliteTable("companies", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  address: text("address").notNull().default(""),
  gstin: text("gstin").notNull().default(""),
  codeNo: text("code_no").notNull().default(""),
  panNo: text("pan_no").notNull().default(""),
  phone: text("phone").notNull().default(""),
  // 'MH' = Maharashtra (CGST + SGST), 'OTHER' = outside state (IGST)
  state: text("state", { enum: ["MH", "OTHER"] }).notNull().default("MH"),
  gstRateBps: integer("gst_rate_bps").notNull().default(500),
  createdAt: integer("created_at").notNull().default(0),
  updatedAt: integer("updated_at").notNull().default(0),
});

export const bills = sqliteTable("bills", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  // 'PACKING' = regular wooden packing bill (items are LxWxH sizes, HSN 4415,
  // GST 5%). 'PARTS' = parts bill (items are free-text descriptions, HSN
  // 39239090, GST 18%, bank details printed). Both share one invoice sequence.
  billType: text("bill_type", { enum: ["PACKING", "PARTS"] })
    .notNull()
    .default("PACKING"),
  invoiceNo: integer("invoice_no").notNull(),
  // 'YYYY-MM-DD'
  invoiceDate: text("invoice_date").notNull(),
  challanNo: text("challan_no").notNull().default(""),
  challanDate: text("challan_date").notNull().default(""),
  poNo: text("po_no").notNull().default(""),
  poDate: text("po_date").notNull().default(""),
  companyId: integer("company_id"),
  companyName: text("company_name").notNull(),
  address: text("address").notNull().default(""),
  gstin: text("gstin").notNull().default(""),
  codeNo: text("code_no").notNull().default(""),
  panNo: text("pan_no").notNull().default(""),
  phone: text("phone").notNull().default(""),
  state: text("state", { enum: ["MH", "OTHER"] }).notNull().default("MH"),
  gstRateBps: integer("gst_rate_bps").notNull().default(500),
  // JSON array of { l, w, h, hsn, qty, ratePaise }
  items: text("items").notNull().default("[]"),
  forwardingPaise: integer("forwarding_paise").notNull().default(0),
  subTotalPaise: integer("sub_total_paise").notNull().default(0),
  cgstPaise: integer("cgst_paise").notNull().default(0),
  sgstPaise: integer("sgst_paise").notNull().default(0),
  igstPaise: integer("igst_paise").notNull().default(0),
  taxPaise: integer("tax_paise").notNull().default(0),
  grandTotalPaise: integer("grand_total_paise").notNull().default(0),
  createdAt: integer("created_at").notNull().default(0),
  updatedAt: integer("updated_at").notNull().default(0),
});

// Saved descriptions for PARTS bills (e.g. the RIJ Engineering gears):
// description + HSN + rate, picked with one tap so a parts bill needs
// only the quantity typed. Seeded once with the Bill 70 gear list.
export const parts = sqliteTable("parts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  desc: text("desc").notNull(),
  hsn: text("hsn").notNull().default("39239090"),
  ratePaise: integer("rate_paise").notNull().default(0),
  uses: integer("uses").notNull().default(0),
  updatedAt: integer("updated_at").notNull().default(0),
});

export const sizes = sqliteTable("sizes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  l: text("l").notNull(),
  w: text("w").notNull(),
  h: text("h").notNull(),
  hsn: text("hsn").notNull().default("4415"),
  ratePaise: integer("rate_paise").notNull().default(0),
  uses: integer("uses").notNull().default(0),
  updatedAt: integer("updated_at").notNull().default(0),
});

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  companyName: text("company_name").notNull(),
  tagline: text("tagline").notNull(),
  addressLine: text("address_line").notNull(),
  propName: text("prop_name").notNull(),
  propPhone: text("prop_phone").notNull(),
  gstin: text("gstin").notNull(),
  terms: text("terms").notNull(),
  declaration: text("declaration").notNull(),
  defaultHsn: text("default_hsn").notNull().default("4415"),
  defaultGstRateBps: integer("default_gst_rate_bps").notNull().default(500),
  nextInvoiceNo: integer("next_invoice_no").notNull().default(30),
  // Clear policy: bills older than this many months are removed from the app
  // database, but only after a Google Drive backup that contains them has
  // succeeded. 0 = keep bills forever (never clear).
  retentionMonths: integer("retention_months").notNull().default(6),
  // Last successful Drive backup: ms epoch and the backup file's name.
  lastBackupAt: integer("last_backup_at").notNull().default(0),
  lastBackupFile: text("last_backup_file").notNull().default(""),
  // Google Drive folder the auto backup saves into. The user can choose a
  // different folder name in Settings; the folder is found by name (or
  // created) in My Drive at backup time.
  backupFolderName: text("backup_folder_name").notNull().default("Mauli Packaging Backup"),
  // Drive ID of the folder picked in the backup folder picker. Empty when
  // the folder was typed by name (or not chosen yet): then the folder is
  // found by name at backup time. The ID wins when both are set, because
  // two Drive folders can share one name.
  backupFolderId: text("backup_folder_id").notNull().default(""),
});
