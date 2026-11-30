// Actions for Mauli Packaging Bill.
//
// The server recomputes every total from the bill's items with integer-paise
// maths (round half-up), so saved numbers always add up exactly:
//   Tax = round(Sub Total x GST%); intra-state CGST = round(Tax/2),
//   SGST = Tax - CGST; inter-state IGST = Tax;
//   Grand Total = Sub Total + Tax + Forwarding Charges.

import { defineAction, z, type ActionsModule, type Ctx } from "./sdk-shim.ts";
import { and, asc, desc, eq, like, lt, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { privileged } from "./privileged.ts";
import * as schema from "./schema";

// ---------------------------------------------------------------------------
// Shared shapes
// ---------------------------------------------------------------------------

const billItemSchema = z.object({
  l: z.string().max(12),
  w: z.string().max(12),
  h: z.string().max(12),
  // Free-text description, used on PARTS bills ("Gear Helical- Input …").
  // Packing bills leave it empty and print the LxWxH size instead. Old
  // saved bills and old backups have no desc — default it to "".
  desc: z.string().max(300).default(""),
  hsn: z.string().max(12),
  qty: z.number().int().min(0).max(1000000),
  ratePaise: z.number().int().min(0).max(100000000),
});

const companySchema = z.object({
  id: z.number(),
  name: z.string(),
  address: z.string(),
  gstin: z.string(),
  codeNo: z.string(),
  panNo: z.string(),
  phone: z.string(),
  state: z.enum(["MH", "OTHER"]),
  gstRateBps: z.number(),
});

const billSchema = z.object({
  id: z.number(),
  // Backups made before the parts bill existed have no billType — they
  // are all packing bills, so default instead of refusing the restore.
  billType: z.enum(["PACKING", "PARTS"]).default("PACKING"),
  invoiceNo: z.number(),
  invoiceDate: z.string(),
  challanNo: z.string(),
  challanDate: z.string(),
  poNo: z.string(),
  poDate: z.string(),
  companyId: z.number().nullable(),
  companyName: z.string(),
  address: z.string(),
  gstin: z.string(),
  codeNo: z.string(),
  panNo: z.string(),
  phone: z.string(),
  state: z.enum(["MH", "OTHER"]),
  gstRateBps: z.number(),
  items: z.array(billItemSchema),
  forwardingPaise: z.number(),
  subTotalPaise: z.number(),
  cgstPaise: z.number(),
  sgstPaise: z.number(),
  igstPaise: z.number(),
  taxPaise: z.number(),
  grandTotalPaise: z.number(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const billSummarySchema = z.object({
  id: z.number(),
  billType: z.enum(["PACKING", "PARTS"]),
  invoiceNo: z.number(),
  invoiceDate: z.string(),
  companyId: z.number().nullable(),
  companyName: z.string(),
  gstRateBps: z.number(),
  state: z.enum(["MH", "OTHER"]),
  subTotalPaise: z.number(),
  taxPaise: z.number(),
  grandTotalPaise: z.number(),
});

const settingsSchema = z.object({
  companyName: z.string(),
  tagline: z.string(),
  addressLine: z.string(),
  propName: z.string(),
  propPhone: z.string(),
  gstin: z.string(),
  terms: z.string(),
  declaration: z.string(),
  defaultHsn: z.string(),
  defaultGstRateBps: z.number(),
  nextInvoiceNo: z.number(),
  retentionMonths: z.number(),
  lastBackupAt: z.number(),
  lastBackupFile: z.string(),
  backupFolderName: z.string(),
  backupFolderId: z.string(),
});

const DEFAULT_BACKUP_FOLDER = "Mauli Packaging Backup";

const sizeSchema = z.object({
  id: z.number(),
  l: z.string(),
  w: z.string(),
  h: z.string(),
  hsn: z.string(),
  ratePaise: z.number(),
  uses: z.number(),
});

const partSchema = z.object({
  id: z.number(),
  desc: z.string(),
  hsn: z.string(),
  ratePaise: z.number(),
  uses: z.number(),
});

type PartRow = typeof schema.parts.$inferSelect;

function rowToPart(row: PartRow): z.infer<typeof partSchema> {
  return {
    id: row.id,
    desc: row.desc,
    hsn: row.hsn,
    ratePaise: row.ratePaise,
    uses: row.uses,
  };
}

const okResponse = z.object({ ok: z.literal(true) });

type BillRow = typeof schema.bills.$inferSelect;
type CompanyRow = typeof schema.companies.$inferSelect;

function rowToBill(row: BillRow): z.infer<typeof billSchema> {
  let items: z.infer<typeof billItemSchema>[] = [];
  try {
    const parsed = z.array(billItemSchema).safeParse(JSON.parse(row.items));
    if (parsed.success) items = parsed.data;
  } catch {
    items = [];
  }
  return {
    id: row.id,
    billType: row.billType,
    invoiceNo: row.invoiceNo,
    invoiceDate: row.invoiceDate,
    challanNo: row.challanNo,
    challanDate: row.challanDate,
    poNo: row.poNo,
    poDate: row.poDate,
    companyId: row.companyId,
    companyName: row.companyName,
    address: row.address,
    gstin: row.gstin,
    codeNo: row.codeNo,
    panNo: row.panNo,
    phone: row.phone,
    state: row.state,
    gstRateBps: row.gstRateBps,
    items,
    forwardingPaise: row.forwardingPaise,
    subTotalPaise: row.subTotalPaise,
    cgstPaise: row.cgstPaise,
    sgstPaise: row.sgstPaise,
    igstPaise: row.igstPaise,
    taxPaise: row.taxPaise,
    grandTotalPaise: row.grandTotalPaise,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function rowToCompany(row: CompanyRow): z.infer<typeof companySchema> {
  return {
    id: row.id,
    name: row.name,
    address: row.address,
    gstin: row.gstin,
    codeNo: row.codeNo,
    panNo: row.panNo,
    phone: row.phone,
    state: row.state,
    gstRateBps: row.gstRateBps,
  };
}

function roundHalfUpDiv(numerator: number, denominator: number): number {
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

function computeTotals(
  items: z.infer<typeof billItemSchema>[],
  gstRateBps: number,
  state: "MH" | "OTHER",
  forwardingPaise: number,
) {
  const valid = items.filter((i) => i.qty > 0 && i.ratePaise > 0);
  const subTotalPaise = valid.reduce((sum, i) => sum + i.qty * i.ratePaise, 0);
  const taxPaise = roundHalfUpDiv(subTotalPaise * gstRateBps, 10000);
  let cgstPaise = 0;
  let sgstPaise = 0;
  let igstPaise = 0;
  if (state === "OTHER") {
    igstPaise = taxPaise;
  } else {
    cgstPaise = roundHalfUpDiv(taxPaise, 2);
    sgstPaise = taxPaise - cgstPaise;
  }
  return {
    valid,
    subTotalPaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    taxPaise,
    grandTotalPaise: subTotalPaise + taxPaise + forwardingPaise,
  };
}

const DEFAULT_SETTINGS: z.infer<typeof settingsSchema> = {
  companyName: "MAULI PACKAGING",
  tagline:
    "Mfrs. & Suppliers of All Types of Wooden Packing Cases, Crates & Packing Materials",
  addressLine: "A/p. Mahalunge Ingle, Tal.Khed, Dist.Pune 410 501.",
  propName: "Kunal Jaid",
  propPhone: "7410108276",
  gstin: "27CWKPJ9755K1ZO",
  terms:
    "1. Goods once sold will not be taken back.\n2. Interest at 20 % p.a. will be charged if payment is not made on due date.\n3. Complaints regarding products will not be accepted ten days post delivery.",
  declaration:
    '* We here by certify that our registration certificate under the GST Act,2017 is in force on the date on which the sale of the goods specified in this tax invoice is made by me/us and the transaction of supply covered by the Tax Invoice has been effected by me/us and it shall be accounted for in the turnover supply while filing of return and the due tax, if any, payble onthe sale has been paid or shall be paid"Futher certified that the particulars given above are true and correct and the amount indicated respresent the prices actually charges and that there is no flow additional consideration directly form the buyer interes @ 18 % P.A. Charged on all outstanding more then one month after invoice has been rendred.',
  defaultHsn: "4415",
  defaultGstRateBps: 500,
  nextInvoiceNo: 30,
  retentionMonths: 6,
  lastBackupAt: 0,
  lastBackupFile: "",
  backupFolderName: DEFAULT_BACKUP_FOLDER,
  backupFolderId: "",
};

async function loadSettings(
  ctx: Ctx,
): Promise<z.infer<typeof settingsSchema>> {
  const db = ctx.db<typeof schema>();
  const rows = await db.select().from(schema.settings).limit(1);
  const row = rows[0];
  if (!row) {
    await db.insert(schema.settings).values({ id: 1, ...DEFAULT_SETTINGS });
    return DEFAULT_SETTINGS;
  }
  return {
    companyName: row.companyName,
    tagline: row.tagline,
    addressLine: row.addressLine,
    propName: row.propName,
    propPhone: row.propPhone,
    gstin: row.gstin,
    terms: row.terms,
    declaration: row.declaration,
    defaultHsn: row.defaultHsn,
    defaultGstRateBps: row.defaultGstRateBps,
    nextInvoiceNo: row.nextInvoiceNo,
    retentionMonths: row.retentionMonths,
    lastBackupAt: row.lastBackupAt,
    lastBackupFile: row.lastBackupFile,
    backupFolderName: row.backupFolderName || DEFAULT_BACKUP_FOLDER,
    backupFolderId: row.backupFolderId || "",
  };
}

// ---------------------------------------------------------------------------
// Backup & clear policy helpers
// ---------------------------------------------------------------------------

// 'YYYY-MM-DD' of the day `months` before the given date (local calendar).
function cutoffDate(months: number, now: Date): string {
  const d = new Date(now.getFullYear(), now.getMonth() - months, now.getDate());
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function stampOf(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

const backupStatusSchema = z.object({
  retentionMonths: z.number(),
  lastBackupAt: z.number(),
  lastBackupFile: z.string(),
  backupFolderName: z.string(),
  backupFolderId: z.string(),
  totalBills: z.number(),
  oldBills: z.number(),
});

const companyInput = {
  name: z.string().trim().min(1, "Company name is needed").max(120),
  address: z.string().max(500).default(""),
  gstin: z.string().trim().max(20).default(""),
  codeNo: z.string().trim().max(30).default(""),
  panNo: z.string().trim().max(15).default(""),
  phone: z.string().trim().max(20).default(""),
  state: z.enum(["MH", "OTHER"]).default("MH"),
  gstRateBps: z.number().int().min(0).max(10000).default(500),
};

const dateOrEmpty = z
  .string()
  .max(10)
  .refine((v) => v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v), "Date must be YYYY-MM-DD");

export const Actions = {
  getSettings: defineAction({
    description: "Returns the shop's bill settings: header text, terms, declaration and defaults.",
    request: z.object({}),
    response: z.object({ settings: settingsSchema }),
    async handler(ctx) {
      return { settings: await loadSettings(ctx) };
    },
  }),

  updateSettings: defineAction({
    description: "Saves edited bill settings (company header, terms, declaration, defaults, next bill number).",
    request: z.object({
      settings: z.object({
        companyName: z.string().trim().min(1, "Company name is needed").max(120),
        tagline: z.string().max(200),
        addressLine: z.string().max(200),
        propName: z.string().max(80),
        propPhone: z.string().max(20),
        gstin: z.string().trim().max(20),
        terms: z.string().max(1000),
        declaration: z.string().max(3000),
        defaultHsn: z.string().trim().max(12),
        defaultGstRateBps: z.number().int().min(0).max(10000),
        nextInvoiceNo: z.number().int().min(1).max(999999999),
        retentionMonths: z.number().int().min(0).max(24),
      }),
    }),
    response: z.object({ settings: settingsSchema }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await loadSettings(ctx);
      await db
        .update(schema.settings)
        .set({ ...args.settings })
        .where(eq(schema.settings.id, 1));
      ctx.invalidateQueries();
      return { settings: await loadSettings(ctx) };
    },
  }),

  listCompanies: defineAction({
    description: "Lists all saved customer companies, A to Z.",
    request: z.object({}),
    response: z.object({ companies: z.array(companySchema) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.companies)
        .orderBy(asc(schema.companies.name));
      return { companies: rows.map(rowToCompany) };
    },
  }),

  saveCompany: defineAction({
    description: "Adds a new company or saves edits to an existing company.",
    request: z.object({
      id: z.number().int().positive().optional(),
      ...companyInput,
    }),
    response: z.object({ company: companySchema }),
    async handler(ctx, args): Promise<{ company: z.infer<typeof companySchema> }> {
      const db = ctx.db<typeof schema>();
      const now = Date.now();
      const all = await db.select().from(schema.companies);
      const clash = all.find(
        (c) => c.name.toLowerCase() === args.name.toLowerCase() && c.id !== args.id,
      );
      if (clash) {
        throw new Error(`"${args.name}" is already saved. Edit that company instead.`);
      }
      const values = {
        name: args.name,
        address: args.address,
        gstin: args.gstin,
        codeNo: args.codeNo,
        panNo: args.panNo,
        phone: args.phone,
        state: args.state,
        gstRateBps: args.gstRateBps,
        updatedAt: now,
      };
      if (args.id) {
        await db.update(schema.companies).set(values).where(eq(schema.companies.id, args.id));
        ctx.invalidateQueries();
        return { company: { id: args.id, ...values } };
      }
      const inserted = await db
        .insert(schema.companies)
        .values({ ...values, createdAt: now })
        .returning({ id: schema.companies.id });
      const row = inserted[0];
      if (!row) throw new Error("Could not save the company. Please try again.");
      ctx.invalidateQueries();
      return { company: { id: row.id, ...values } };
    },
  }),

  deleteCompany: defineAction({
    description: "Deletes a saved company. Its old bills stay saved.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.companies).where(eq(schema.companies.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  listSizes: defineAction({
    description: "Lists saved sizes with HSN and rate, most used first, for one-tap suggestions.",
    request: z.object({}),
    response: z.object({ sizes: z.array(sizeSchema) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.sizes)
        .orderBy(desc(schema.sizes.uses), desc(schema.sizes.updatedAt))
        .limit(200);
      return {
        sizes: rows.map((r) => ({
          id: r.id,
          l: r.l,
          w: r.w,
          h: r.h,
          hsn: r.hsn,
          ratePaise: r.ratePaise,
          uses: r.uses,
        })),
      };
    },
  }),

  saveSize: defineAction({
    description:
      "Adds a new saved size or saves edits to one: Length x Width x Height with HSN and rate, used as one-tap suggestions on bills.",
    request: z.object({
      id: z.number().int().positive().optional(),
      l: z.string().trim().min(1, "Length is needed").max(12),
      w: z.string().trim().min(1, "Width is needed").max(12),
      h: z.string().trim().min(1, "Height is needed").max(12),
      hsn: z.string().trim().max(12).default("4415"),
      ratePaise: z.number().int().min(0).max(100000000).default(0),
    }),
    response: z.object({ size: sizeSchema }),
    async handler(ctx, args): Promise<{ size: z.infer<typeof sizeSchema> }> {
      const db = ctx.db<typeof schema>();
      const now = Date.now();
      const all = await db.select().from(schema.sizes);
      const clash = all.find(
        (s) =>
          s.l === args.l && s.w === args.w && s.h === args.h && s.hsn === args.hsn && s.id !== args.id,
      );
      if (clash) {
        throw new Error(
          `Size ${args.l} x ${args.w} x ${args.h} is already saved. Edit that size instead.`,
        );
      }
      if (args.id) {
        const existing = all.find((s) => s.id === args.id);
        if (!existing) throw new Error("This size is not saved anymore.");
        await db
          .update(schema.sizes)
          .set({
            l: args.l,
            w: args.w,
            h: args.h,
            hsn: args.hsn,
            ratePaise: args.ratePaise,
            updatedAt: now,
          })
          .where(eq(schema.sizes.id, args.id));
        ctx.invalidateQueries();
        return {
          size: {
            id: args.id,
            l: args.l,
            w: args.w,
            h: args.h,
            hsn: args.hsn,
            ratePaise: args.ratePaise,
            uses: existing.uses,
          },
        };
      }
      const inserted = await db
        .insert(schema.sizes)
        .values({
          l: args.l,
          w: args.w,
          h: args.h,
          hsn: args.hsn,
          ratePaise: args.ratePaise,
          uses: 0,
          updatedAt: now,
        })
        .returning({ id: schema.sizes.id });
      const row = inserted[0];
      if (!row) throw new Error("Could not save the size. Please try again.");
      ctx.invalidateQueries();
      return {
        size: {
          id: row.id,
          l: args.l,
          w: args.w,
          h: args.h,
          hsn: args.hsn,
          ratePaise: args.ratePaise,
          uses: 0,
        },
      };
    },
  }),

  deleteSize: defineAction({
    description: "Deletes one saved size suggestion.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.sizes).where(eq(schema.sizes.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  listParts: defineAction({
    description:
      "Lists the saved PARTS-bill descriptions (description, HSN, rate), most used first, for one-tap picking on a parts bill.",
    request: z.object({}),
    response: z.object({ parts: z.array(partSchema) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.parts)
        .orderBy(desc(schema.parts.uses), desc(schema.parts.updatedAt))
        .limit(500);
      return { parts: rows.map(rowToPart) };
    },
  }),

  savePart: defineAction({
    description:
      "Adds a new saved PARTS description or saves edits to one (description, HSN, rate). Nothing is locked: the saved rate or description can be changed whenever it changes.",
    request: z.object({
      id: z.number().int().positive().optional(),
      desc: z.string().trim().min(1, "Description is needed").max(300),
      hsn: z.string().trim().max(12).default("39239090"),
      ratePaise: z.number().int().min(0).max(100000000).default(0),
    }),
    response: z.object({ part: partSchema }),
    async handler(ctx, args): Promise<{ part: z.infer<typeof partSchema> }> {
      const db = ctx.db<typeof schema>();
      const now = Date.now();
      const all = await db.select().from(schema.parts);
      const clash = all.find(
        (p) => p.desc.toLowerCase() === args.desc.toLowerCase() && p.id !== args.id,
      );
      if (clash) {
        throw new Error("This description is already saved. Edit that one instead.");
      }
      if (args.id) {
        const existing = all.find((p) => p.id === args.id);
        if (!existing) throw new Error("This description is not saved anymore.");
        await db
          .update(schema.parts)
          .set({ desc: args.desc, hsn: args.hsn, ratePaise: args.ratePaise, updatedAt: now })
          .where(eq(schema.parts.id, args.id));
        ctx.invalidateQueries();
        return {
          part: { id: args.id, desc: args.desc, hsn: args.hsn, ratePaise: args.ratePaise, uses: existing.uses },
        };
      }
      const inserted = await db
        .insert(schema.parts)
        .values({ desc: args.desc, hsn: args.hsn, ratePaise: args.ratePaise, uses: 0, updatedAt: now })
        .returning({ id: schema.parts.id });
      const row = inserted[0];
      if (!row) throw new Error("Could not save the description. Please try again.");
      ctx.invalidateQueries();
      return {
        part: { id: row.id, desc: args.desc, hsn: args.hsn, ratePaise: args.ratePaise, uses: 0 },
      };
    },
  }),

  deletePart: defineAction({
    description: "Deletes one saved PARTS description. Bills already made with it are not changed.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.parts).where(eq(schema.parts.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  saveBill: defineAction({
    description:
      "Saves a bill (new or edited). Totals are recomputed exactly on the server; the company and sizes on the bill are remembered for next time.",
    request: z.object({
      id: z.number().int().positive().optional(),
      billType: z.enum(["PACKING", "PARTS"]).default("PACKING"),
      invoiceNo: z.number().int().min(1).max(999999999),
      invoiceDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be YYYY-MM-DD"),
      challanNo: z.string().max(30).default(""),
      challanDate: dateOrEmpty.default(""),
      poNo: z.string().max(30).default(""),
      poDate: dateOrEmpty.default(""),
      companyId: z.number().int().positive().nullable().default(null),
      companyName: z.string().trim().min(1, "Company name is needed").max(120),
      address: z.string().max(500).default(""),
      gstin: z.string().trim().max(20).default(""),
      codeNo: z.string().trim().max(30).default(""),
      panNo: z.string().trim().max(15).default(""),
      phone: z.string().trim().max(20).default(""),
      state: z.enum(["MH", "OTHER"]).default("MH"),
      gstRateBps: z.number().int().min(0).max(10000).default(500),
      items: z.array(billItemSchema).max(50),
      forwardingPaise: z.number().int().min(0).max(100000000).default(0),
    }),
    response: z.object({ bill: billSchema }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const now = Date.now();
      const settings = await loadSettings(ctx);

      const sameNo = await db
        .select()
        .from(schema.bills)
        .where(eq(schema.bills.invoiceNo, args.invoiceNo));
      const clash = sameNo.find((b) => b.id !== args.id);
      if (clash) {
        throw new Error(
          `Bill No. ${args.invoiceNo} is already used for ${clash.companyName}. Next free bill number is ${settings.nextInvoiceNo}.`,
        );
      }

      const totals = computeTotals(args.items, args.gstRateBps, args.state, args.forwardingPaise);

      // Remember the company: update the picked company, else find by name,
      // else create it. Only fields filled on this bill overwrite old values.
      let companyId = args.companyId;
      const allCompanies = await db.select().from(schema.companies);
      let company =
        (companyId ? allCompanies.find((c) => c.id === companyId) : undefined) ??
        allCompanies.find(
          (c) => c.name.toLowerCase() === args.companyName.toLowerCase(),
        );
      const companyValues = {
        name: args.companyName,
        address: args.address || company?.address || "",
        gstin: args.gstin || company?.gstin || "",
        codeNo: args.codeNo || company?.codeNo || "",
        panNo: args.panNo || company?.panNo || "",
        phone: args.phone || company?.phone || "",
        state: args.state,
        gstRateBps: args.gstRateBps,
        updatedAt: now,
      };
      if (company) {
        await db
          .update(schema.companies)
          .set(companyValues)
          .where(eq(schema.companies.id, company.id));
        companyId = company.id;
      } else {
        const inserted = await db
          .insert(schema.companies)
          .values({ ...companyValues, createdAt: now })
          .returning({ id: schema.companies.id });
        companyId = inserted[0]?.id ?? null;
      }

      // Remember each size + HSN + rate used on this bill. The sizes are
      // loaded once and matched in memory — one read per bill save, not
      // one read per item on the bill. PARTS bills have descriptions, not
      // sizes, so they never touch the sizes list.
      const allSizes = args.billType === "PACKING" ? await db.select().from(schema.sizes) : [];
      for (const item of args.billType === "PACKING" ? totals.valid : []) {
        const match = allSizes.find(
          (s) => s.l === item.l && s.w === item.w && s.h === item.h && s.hsn === item.hsn,
        );
        if (match) {
          match.ratePaise = item.ratePaise;
          match.uses += 1;
          await db
            .update(schema.sizes)
            .set({ ratePaise: item.ratePaise, uses: match.uses, updatedAt: now })
            .where(eq(schema.sizes.id, match.id));
        } else {
          const inserted = await db
            .insert(schema.sizes)
            .values({
              l: item.l,
              w: item.w,
              h: item.h,
              hsn: item.hsn,
              ratePaise: item.ratePaise,
              uses: 1,
              updatedAt: now,
            })
            .returning({ id: schema.sizes.id });
          const newId = inserted[0]?.id;
          if (newId) {
            allSizes.push({
              id: newId,
              l: item.l,
              w: item.w,
              h: item.h,
              hsn: item.hsn,
              ratePaise: item.ratePaise,
              uses: 1,
              updatedAt: now,
            });
          }
        }
      }

      // Remember each description used on a PARTS bill, the same way
      // sizes are remembered on packing bills: a description typed once
      // is saved for one-tap picking next time, and its saved rate and
      // HSN follow what was last used. Nothing is locked.
      if (args.billType === "PARTS") {
        const allParts = await db.select().from(schema.parts);
        for (const item of totals.valid) {
          const desc = item.desc.trim();
          if (!desc) continue;
          const match = allParts.find(
            (p) => p.desc.toLowerCase() === desc.toLowerCase(),
          );
          if (match) {
            match.ratePaise = item.ratePaise;
            match.hsn = item.hsn || match.hsn;
            match.uses += 1;
            await db
              .update(schema.parts)
              .set({
                ratePaise: item.ratePaise,
                hsn: match.hsn,
                uses: match.uses,
                updatedAt: now,
              })
              .where(eq(schema.parts.id, match.id));
          } else {
            const inserted = await db
              .insert(schema.parts)
              .values({
                desc,
                hsn: item.hsn || "39239090",
                ratePaise: item.ratePaise,
                uses: 1,
                updatedAt: now,
              })
              .returning({ id: schema.parts.id });
            const newId = inserted[0]?.id;
            if (newId) {
              allParts.push({
                id: newId,
                desc,
                hsn: item.hsn || "39239090",
                ratePaise: item.ratePaise,
                uses: 1,
                updatedAt: now,
              });
            }
          }
        }
      }

      const billValues = {
        billType: args.billType,
        invoiceNo: args.invoiceNo,
        invoiceDate: args.invoiceDate,
        challanNo: args.challanNo,
        challanDate: args.challanDate,
        poNo: args.poNo,
        poDate: args.poDate,
        companyId,
        companyName: args.companyName,
        address: args.address,
        gstin: args.gstin,
        codeNo: args.codeNo,
        panNo: args.panNo,
        phone: args.phone,
        state: args.state,
        gstRateBps: args.gstRateBps,
        items: JSON.stringify(args.items),
        forwardingPaise: args.forwardingPaise,
        subTotalPaise: totals.subTotalPaise,
        cgstPaise: totals.cgstPaise,
        sgstPaise: totals.sgstPaise,
        igstPaise: totals.igstPaise,
        taxPaise: totals.taxPaise,
        grandTotalPaise: totals.grandTotalPaise,
        updatedAt: now,
      };

      let billId: number;
      if (args.id) {
        await db.update(schema.bills).set(billValues).where(eq(schema.bills.id, args.id));
        billId = args.id;
      } else {
        const inserted = await db
          .insert(schema.bills)
          .values({ ...billValues, createdAt: now })
          .returning({ id: schema.bills.id });
        const newId = inserted[0]?.id;
        if (!newId) throw new Error("Could not save the bill. Please try again.");
        billId = newId;
      }

      // Keep bill numbers sequential: next number moves past this one.
      if (args.invoiceNo >= settings.nextInvoiceNo) {
        await db
          .update(schema.settings)
          .set({ nextInvoiceNo: args.invoiceNo + 1 })
          .where(eq(schema.settings.id, 1));
      }

      const saved = await db
        .select()
        .from(schema.bills)
        .where(eq(schema.bills.id, billId));
      const row = saved[0];
      if (!row) throw new Error("Could not save the bill. Please try again.");
      ctx.invalidateQueries();
      return { bill: rowToBill(row) };
    },
  }),

  listBills: defineAction({
    description:
      "Lists saved bills, newest bill number first. Filters run on the server so old bills load fast: search matches bill number, company name, date (2026-11-29 or 29/11/2026) or grand total amount; month (YYYY-MM) and company filters narrow further. Returns the page of bills plus the total number matching.",
    request: z.object({
      companyId: z.number().int().positive().optional(),
      month: z
        .string()
        .regex(/^\d{4}-\d{2}$/, "Month must be YYYY-MM")
        .optional(),
      search: z.string().trim().max(60).optional(),
      limit: z.number().int().positive().max(1000).default(200),
    }),
    response: z.object({ bills: z.array(billSummarySchema), count: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const conditions = [];
      if (args.companyId) conditions.push(eq(schema.bills.companyId, args.companyId));
      if (args.month) conditions.push(like(schema.bills.invoiceDate, `${args.month}%`));
      const q = (args.search ?? "").trim();
      if (q) {
        const any = [];
        any.push(like(schema.bills.companyName, `%${q}%`));
        any.push(sql`CAST(${schema.bills.invoiceNo} AS TEXT) LIKE ${`%${q}%`}`);
        const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(q);
        if (dmy) {
          const iso = `${dmy[3]}-${(dmy[2] ?? "").padStart(2, "0")}-${(dmy[1] ?? "").padStart(2, "0")}`;
          any.push(eq(schema.bills.invoiceDate, iso));
        } else if (/^\d{4}-\d{2}(-\d{2})?$/.test(q)) {
          any.push(like(schema.bills.invoiceDate, `${q}%`));
        }
        const plain = q.replace(/,/g, "");
        if (/^\d+$/.test(plain)) {
          any.push(eq(schema.bills.invoiceNo, Number(plain)));
          any.push(eq(schema.bills.grandTotalPaise, Number(plain) * 100));
        } else if (/^\d+\.\d{1,2}$/.test(plain)) {
          const [whole = "0", frac = ""] = plain.split(".");
          const paise = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
          any.push(eq(schema.bills.grandTotalPaise, paise));
        }
        const anyOr = or(...any);
        if (anyOr) conditions.push(anyOr);
      }
      const where = conditions.length > 0 ? and(...conditions) : undefined;
      // One pass only, and only the columns the list shows: the items JSON
      // of every bill is never hauled out of the database for a list, and
      // the match count is a SQL count, not a second full scan — so the
      // list and search stay fast even with thousands of bills.
      const countRows = await db
        .select({ n: sql<number>`count(*)` })
        .from(schema.bills)
        .where(where);
      const rows = await db
        .select({
          id: schema.bills.id,
          billType: schema.bills.billType,
          invoiceNo: schema.bills.invoiceNo,
          invoiceDate: schema.bills.invoiceDate,
          companyId: schema.bills.companyId,
          companyName: schema.bills.companyName,
          gstRateBps: schema.bills.gstRateBps,
          state: schema.bills.state,
          subTotalPaise: schema.bills.subTotalPaise,
          taxPaise: schema.bills.taxPaise,
          grandTotalPaise: schema.bills.grandTotalPaise,
        })
        .from(schema.bills)
        .where(where)
        .orderBy(desc(schema.bills.invoiceNo))
        .limit(args.limit);
      return { count: countRows[0]?.n ?? 0, bills: rows };
    },
  }),

  getBill: defineAction({
    description: "Returns one full saved bill by id.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ bill: billSchema }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.bills)
        .where(eq(schema.bills.id, args.id));
      const row = rows[0];
      if (!row) throw new Error("This bill is not saved anymore.");
      return { bill: rowToBill(row) };
    },
  }),

  deleteBill: defineAction({
    description: "Deletes one saved bill.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<z.infer<typeof okResponse>> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.bills).where(eq(schema.bills.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getInsights: defineAction({
    description:
      "Money totals from saved bills: today, this month and all time, GST split, top companies and month-wise totals.",
    request: z.object({
      today: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      month: z.string().regex(/^\d{4}-\d{2}$/),
    }),
    response: z.object({
      today: z.object({
        bills: z.number(),
        grandTotalPaise: z.number(),
      }),
      thisMonth: z.object({
        bills: z.number(),
        grandTotalPaise: z.number(),
      }),
      allTime: z.object({
        bills: z.number(),
        subTotalPaise: z.number(),
        cgstPaise: z.number(),
        sgstPaise: z.number(),
        igstPaise: z.number(),
        taxPaise: z.number(),
        grandTotalPaise: z.number(),
      }),
      topCompanies: z.array(
        z.object({
          companyName: z.string(),
          bills: z.number(),
          grandTotalPaise: z.number(),
        }),
      ),
      months: z.array(
        z.object({
          month: z.string(),
          bills: z.number(),
          subTotalPaise: z.number(),
          taxPaise: z.number(),
          grandTotalPaise: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      // Aggregates run inside SQLite: only a handful of summary rows ever
      // come back, however many bills are saved — the old way loaded every
      // bill row into memory and added them up one by one.
      const sums = {
        bills: sql<number>`count(*)`,
        subTotalPaise: sql<number>`coalesce(sum(${schema.bills.subTotalPaise}), 0)`,
        cgstPaise: sql<number>`coalesce(sum(${schema.bills.cgstPaise}), 0)`,
        sgstPaise: sql<number>`coalesce(sum(${schema.bills.sgstPaise}), 0)`,
        igstPaise: sql<number>`coalesce(sum(${schema.bills.igstPaise}), 0)`,
        taxPaise: sql<number>`coalesce(sum(${schema.bills.taxPaise}), 0)`,
        grandTotalPaise: sql<number>`coalesce(sum(${schema.bills.grandTotalPaise}), 0)`,
      };
      const dayMonth = {
        bills: sql<number>`count(*)`,
        grandTotalPaise: sql<number>`coalesce(sum(${schema.bills.grandTotalPaise}), 0)`,
      };
      const monthKey = sql<string>`substr(${schema.bills.invoiceDate}, 1, 7)`;
      const [allRows, todayRows, monthRows, topRows, monthList] = await Promise.all([
        db.select(sums).from(schema.bills),
        db
          .select(dayMonth)
          .from(schema.bills)
          .where(eq(schema.bills.invoiceDate, args.today)),
        db
          .select(dayMonth)
          .from(schema.bills)
          .where(like(schema.bills.invoiceDate, `${args.month}%`)),
        db
          .select({
            companyName: schema.bills.companyName,
            bills: sql<number>`count(*)`,
            grandTotalPaise: sql<number>`coalesce(sum(${schema.bills.grandTotalPaise}), 0)`,
          })
          .from(schema.bills)
          .groupBy(schema.bills.companyName)
          .orderBy(desc(sql`sum(${schema.bills.grandTotalPaise})`))
          .limit(5),
        db
          .select({
            month: monthKey,
            bills: sql<number>`count(*)`,
            subTotalPaise: sql<number>`coalesce(sum(${schema.bills.subTotalPaise}), 0)`,
            taxPaise: sql<number>`coalesce(sum(${schema.bills.taxPaise}), 0)`,
            grandTotalPaise: sql<number>`coalesce(sum(${schema.bills.grandTotalPaise}), 0)`,
          })
          .from(schema.bills)
          .groupBy(monthKey)
          .orderBy(desc(monthKey))
          .limit(12),
      ]);
      const blank = {
        bills: 0,
        subTotalPaise: 0,
        cgstPaise: 0,
        sgstPaise: 0,
        igstPaise: 0,
        taxPaise: 0,
        grandTotalPaise: 0,
      };
      return {
        today: todayRows[0] ?? { bills: 0, grandTotalPaise: 0 },
        thisMonth: monthRows[0] ?? { bills: 0, grandTotalPaise: 0 },
        allTime: allRows[0] ?? blank,
        topCompanies: topRows,
        months: monthList,
      };
    },
  }),

  getBackupStatus: defineAction({
    description:
      "Backup & clear policy status: keep period in months, when the last Google Drive backup ran, and how many bills are older than the keep period.",
    request: z.object({}),
    response: z.object({ status: backupStatusSchema }),
    async handler(ctx): Promise<{ status: z.infer<typeof backupStatusSchema> }> {
      const db = ctx.db<typeof schema>();
      const settings = await loadSettings(ctx);
      // Counts in SQL — never pull every bill date just to count them.
      const totalRows = await db
        .select({ n: sql<number>`count(*)` })
        .from(schema.bills);
      let oldBills = 0;
      if (settings.retentionMonths > 0) {
        const cutoff = cutoffDate(settings.retentionMonths, new Date());
        const oldRows = await db
          .select({ n: sql<number>`count(*)` })
          .from(schema.bills)
          .where(lt(schema.bills.invoiceDate, cutoff));
        oldBills = oldRows[0]?.n ?? 0;
      }
      return {
        status: {
          retentionMonths: settings.retentionMonths,
          lastBackupAt: settings.lastBackupAt,
          lastBackupFile: settings.lastBackupFile,
          backupFolderName: settings.backupFolderName,
          backupFolderId: settings.backupFolderId,
          totalBills: totalRows[0]?.n ?? 0,
          oldBills,
        },
      };
    },
  }),

  updateBackupFolder: defineAction({
    description:
      "Chooses the Google Drive folder the auto backup saves into. Give a folderId from the folder picker to pin that exact folder, or just a folderName to find it by name (made at the next backup if missing). Empty name and id reset to the default 'Mauli Packaging Backup' folder.",
    request: z.object({
      folderName: z
        .string()
        .trim()
        .max(80)
        .refine((v) => !/[\n\r]/.test(v), "Folder name must be one line"),
      folderId: z.string().trim().max(200).default(""),
    }),
    response: z.object({ backupFolderName: z.string(), backupFolderId: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await loadSettings(ctx);
      const backupFolderName = args.folderName || DEFAULT_BACKUP_FOLDER;
      const backupFolderId = args.folderName ? args.folderId : "";
      await db
        .update(schema.settings)
        .set({ backupFolderName, backupFolderId })
        .where(eq(schema.settings.id, 1));
      ctx.invalidateQueries();
      return { backupFolderName, backupFolderId };
    },
  }),

  listDriveFolders: defineAction({
    description:
      "Lists the folders in the connected Google Drive (name + ID), so the user can pick the backup folder from a list instead of typing its name.",
    request: z.object({}),
    response: z.object({
      folders: z.array(z.object({ folderId: z.string(), folderName: z.string() })),
    }),
    privileged: [privileged.listDriveFolders],
    async handler(ctx) {
      await loadSettings(ctx);
      const result = await ctx.executePrivileged(privileged.listDriveFolders, {});
      return { folders: result.folders };
    },
  }),

  getDriveAccount: defineAction({
    description:
      "Shows which Google Drive account backups go to: connected or not, the account name and email, and the disconnect link for switching accounts.",
    request: z.object({}),
    response: z.object({
      connected: z.boolean(),
      displayName: z.string(),
      emailAddress: z.string(),
      disconnectUrl: z.string(),
    }),
    privileged: [privileged.getDriveAccount],
    async handler(ctx) {
      await loadSettings(ctx);
      return await ctx.executePrivileged(privileged.getDriveAccount, {});
    },
  }),

  runDriveBackup: defineAction({
    description:
      "Saves a full backup of all bills, companies, sizes and settings to the Google Drive backup folder chosen in Settings (default 'Mauli Packaging Backup'), then removes bills older than the keep period (they stay in the Drive backup). If the backup fails, nothing is removed.",
    request: z.object({}),
    response: z.object({
      fileName: z.string(),
      folderName: z.string(),
      billsBackedUp: z.number(),
      billsCleared: z.number(),
      backedUpAt: z.number(),
    }),
    privileged: [privileged.uploadBackupToDrive],
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const settings = await loadSettings(ctx);
      const now = new Date();

      const billRows = await db
        .select()
        .from(schema.bills)
        .orderBy(asc(schema.bills.invoiceNo));
      const companyRows = await db
        .select()
        .from(schema.companies)
        .orderBy(asc(schema.companies.name));
      const sizeRows = await db.select().from(schema.sizes);
      const partRows = await db.select().from(schema.parts);

      const payload = {
        app: "mauli-packaging-bill",
        version: 1,
        exportedAt: now.toISOString(),
        settings,
        companies: companyRows.map(rowToCompany),
        sizes: sizeRows.map((r) => ({
          id: r.id,
          l: r.l,
          w: r.w,
          h: r.h,
          hsn: r.hsn,
          ratePaise: r.ratePaise,
          uses: r.uses,
        })),
        parts: partRows.map(rowToPart),
        bills: billRows.map(rowToBill),
      };

      const folderName = settings.backupFolderName || DEFAULT_BACKUP_FOLDER;
      const fileName = `mauli-backup-${stampOf(now)}.json`;
      const uploaded = await ctx.executePrivileged(privileged.uploadBackupToDrive, {
        fileName,
        folderName,
        folderId: settings.backupFolderId,
        content: JSON.stringify(payload),
      });

      // The backup is confirmed in Drive. Record it (and the exact folder
      // it landed in), then apply the clear policy: bills dated before
      // the cutoff leave the app database.
      const backedUpAt = Date.now();
      await db
        .update(schema.settings)
        .set({
          lastBackupAt: backedUpAt,
          lastBackupFile: uploaded.fileName,
          backupFolderName: uploaded.folderName || folderName,
          backupFolderId: uploaded.folderId || settings.backupFolderId,
        })
        .where(eq(schema.settings.id, 1));

      let billsCleared = 0;
      if (settings.retentionMonths > 0) {
        const cutoff = cutoffDate(settings.retentionMonths, now);
        const old = await db
          .select({ id: schema.bills.id })
          .from(schema.bills)
          .where(lt(schema.bills.invoiceDate, cutoff));
        if (old.length > 0) {
          await db.delete(schema.bills).where(lt(schema.bills.invoiceDate, cutoff));
          billsCleared = old.length;
        }
      }

      ctx.invalidateQueries();
      return {
        fileName: uploaded.fileName,
        folderName,
        billsBackedUp: billRows.length,
        billsCleared,
        backedUpAt,
      };
    },
  }),

  listDriveBackups: defineAction({
    description:
      "Lists the backup files saved in the chosen Google Drive backup folder, newest first, so one can be picked for restore.",
    request: z.object({}),
    response: z.object({
      folderName: z.string(),
      folderId: z.string(),
      files: z.array(
        z.object({
          fileId: z.string(),
          fileName: z.string(),
          createdTime: z.string(),
        }),
      ),
    }),
    privileged: [privileged.listDriveBackups],
    async handler(ctx) {
      const settings = await loadSettings(ctx);
      const folderName = settings.backupFolderName || DEFAULT_BACKUP_FOLDER;
      const result = await ctx.executePrivileged(privileged.listDriveBackups, {
        folderName,
        folderId: settings.backupFolderId,
      });
      return { folderName: result.folderName, folderId: result.folderId, files: result.files };
    },
  }),

  restoreDriveBackup: defineAction({
    description:
      "Restores one Google Drive backup file: replaces ALL bills, companies, sizes and settings in the app with the backup's, exactly as saved — same ids, same totals, no duplicates. The whole backup is checked before anything is replaced, so a bad file changes nothing. Only the last-backup markers and the backup folder choice are kept from the current app.",
    request: z.object({ fileId: z.string().min(1).max(200) }),
    response: z.object({
      fileName: z.string(),
      billsRestored: z.number(),
      companiesRestored: z.number(),
      sizesRestored: z.number(),
      grandTotalPaise: z.number(),
    }),
    privileged: [privileged.downloadDriveBackup],
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const downloaded = await ctx.executePrivileged(privileged.downloadDriveBackup, {
        fileId: args.fileId,
      });

      // ---- Validate the whole backup BEFORE touching any data. ----
      let raw: unknown;
      try {
        raw = JSON.parse(downloaded.content);
      } catch {
        throw new Error("That file is not a Mauli Packaging backup. Nothing was changed.");
      }
      const payloadSchema = z.object({
        app: z.literal("mauli-packaging-bill"),
        // Backups made before the folder choice existed have no
        // backupFolderName / backupFolderId in their settings; default
        // them instead of refusing the restore.
        settings: settingsSchema.extend({
          backupFolderName: z.string().default(DEFAULT_BACKUP_FOLDER),
          backupFolderId: z.string().default(""),
        }),
        companies: z.array(companySchema),
        sizes: z.array(sizeSchema),
        // Backups made before the parts catalog existed have no parts;
        // default to empty instead of refusing the restore.
        parts: z.array(partSchema).default([]),
        bills: z.array(billSchema),
      });
      const parsed = payloadSchema.safeParse(raw);
      if (!parsed.success) {
        throw new Error("That backup file is damaged or incomplete. Nothing was changed.");
      }
      const payload = parsed.data;

      const billIds = new Set<number>();
      const invoiceNos = new Set<number>();
      for (const b of payload.bills) {
        if (billIds.has(b.id) || invoiceNos.has(b.invoiceNo)) {
          throw new Error("That backup has duplicate bills inside it. Nothing was changed.");
        }
        billIds.add(b.id);
        invoiceNos.add(b.invoiceNo);
      }
      const companyIds = new Set<number>();
      for (const c of payload.companies) {
        if (companyIds.has(c.id)) {
          throw new Error("That backup has duplicate companies inside it. Nothing was changed.");
        }
        companyIds.add(c.id);
      }
      const sizeIds = new Set<number>();
      for (const s of payload.sizes) {
        if (sizeIds.has(s.id)) {
          throw new Error("That backup has duplicate sizes inside it. Nothing was changed.");
        }
        sizeIds.add(s.id);
      }
      const partIds = new Set<number>();
      for (const p of payload.parts) {
        if (partIds.has(p.id)) {
          throw new Error("That backup has duplicate descriptions inside it. Nothing was changed.");
        }
        partIds.add(p.id);
      }

      // ---- Replace everything in one atomic batch. ----
      const current = await loadSettings(ctx);
      const statements: BatchItem<"sqlite">[] = [
        db.delete(schema.bills),
        db.delete(schema.companies),
        db.delete(schema.sizes),
        db.delete(schema.parts),
      ];
      for (const c of payload.companies) {
        statements.push(
          db.insert(schema.companies).values({
            id: c.id,
            name: c.name,
            address: c.address,
            gstin: c.gstin,
            codeNo: c.codeNo,
            panNo: c.panNo,
            phone: c.phone,
            state: c.state,
            gstRateBps: c.gstRateBps,
            createdAt: 0,
            updatedAt: 0,
          }),
        );
      }
      for (const s of payload.sizes) {
        statements.push(
          db.insert(schema.sizes).values({
            id: s.id,
            l: s.l,
            w: s.w,
            h: s.h,
            hsn: s.hsn,
            ratePaise: s.ratePaise,
            uses: s.uses,
            updatedAt: 0,
          }),
        );
      }
      for (const p of payload.parts) {
        statements.push(
          db.insert(schema.parts).values({
            id: p.id,
            desc: p.desc,
            hsn: p.hsn,
            ratePaise: p.ratePaise,
            uses: p.uses,
            updatedAt: 0,
          }),
        );
      }
      let grandTotalPaise = 0;
      for (const b of payload.bills) {
        grandTotalPaise += b.grandTotalPaise;
        statements.push(
          db.insert(schema.bills).values({
            id: b.id,
            billType: b.billType,
            invoiceNo: b.invoiceNo,
            invoiceDate: b.invoiceDate,
            challanNo: b.challanNo,
            challanDate: b.challanDate,
            poNo: b.poNo,
            poDate: b.poDate,
            // Keep the company link only when that company is in the backup.
            companyId: b.companyId !== null && companyIds.has(b.companyId) ? b.companyId : null,
            companyName: b.companyName,
            address: b.address,
            gstin: b.gstin,
            codeNo: b.codeNo,
            panNo: b.panNo,
            phone: b.phone,
            state: b.state,
            gstRateBps: b.gstRateBps,
            items: JSON.stringify(b.items),
            forwardingPaise: b.forwardingPaise,
            subTotalPaise: b.subTotalPaise,
            cgstPaise: b.cgstPaise,
            sgstPaise: b.sgstPaise,
            igstPaise: b.igstPaise,
            taxPaise: b.taxPaise,
            grandTotalPaise: b.grandTotalPaise,
            createdAt: b.createdAt,
            updatedAt: b.updatedAt,
          }),
        );
      }
      statements.push(
        db
          .update(schema.settings)
          .set({
            ...payload.settings,
            // The backup folder choice and last-backup markers belong to
            // this phone's setup, not to the backup: keep the current ones.
            backupFolderName: current.backupFolderName,
            backupFolderId: current.backupFolderId,
            lastBackupAt: current.lastBackupAt,
            lastBackupFile: current.lastBackupFile,
          })
          .where(eq(schema.settings.id, 1)),
      );
      const [first, ...rest] = statements;
      if (first) await db.batch([first, ...rest]);

      ctx.invalidateQueries();
      return {
        fileName: downloaded.fileName,
        billsRestored: payload.bills.length,
        companiesRestored: payload.companies.length,
        sizesRestored: payload.sizes.length,
        grandTotalPaise,
      };
    },
  }),
} satisfies ActionsModule;
