// The paper bill itself — a faithful replica of the printed MAULI PACKAGING
// GST invoice. Always black on white, Arial, straight ruled lines, numbers
// right-aligned in RS. / PS. columns. Used for the live preview, the saved
// bill view, and (via print CSS) printing.

import { useEffect, useRef, useState } from "react";

import {
amountInWords,
bpsToPercentLabel,
formatBillDate,
itemLabel,
paiseToSheet,
PARTS_BANK_LINES,
splitPaise,
type BillTotals,
} from "../lib/money";
import type { PdfBill, PdfSettings } from "../lib/pdf";

function RsPs({ paise, bold }: { paise: number; bold?: boolean }) {
  const { rs, ps } = splitPaise(paise);
  return (
    <>
      <td className={`border-l border-black px-1 text-right align-top ${bold ? "font-bold" : ""}`}>
        {rs}
      </td>
      <td className={`border-l border-black px-1 text-right align-top ${bold ? "font-bold" : ""}`}>
        {ps > 0 ? String(ps).padStart(2, "0") : ""}
      </td>
    </>
  );
}

export function BillPaper({
  settings,
  bill,
  totals,
}: {
  settings: PdfSettings;
  bill: PdfBill;
  totals: BillTotals;
}) {
  const half = Math.floor(bill.gstRateBps / 2);
  const totalRows: { label: string; pct: string; paise: number | null; bold?: boolean }[] = [
    { label: "SUB TOTAL", pct: "", paise: totals.subTotalPaise },
    {
      label: "Add CGST",
      pct: bill.state === "MH" ? `${bpsToPercentLabel(half)} %` : "",
      paise: bill.state === "MH" ? totals.cgstPaise : null,
    },
    {
      label: "Add SGST",
      pct: bill.state === "MH" ? `${bpsToPercentLabel(bill.gstRateBps - half)} %` : "",
      paise: bill.state === "MH" ? totals.sgstPaise : null,
    },
    {
      label: "Add IGST",
      pct: bill.state === "OTHER" ? `${bpsToPercentLabel(bill.gstRateBps)} %` : "",
      paise: bill.state === "OTHER" ? totals.igstPaise : null,
    },
    { label: "Tax Amount GST", pct: "", paise: totals.taxPaise },
    {
      label: "Forwarding Charges",
      pct: "",
      paise: totals.forwardingPaise > 0 ? totals.forwardingPaise : null,
    },
    { label: "GRAND TOTAL", pct: "", paise: totals.grandTotalPaise, bold: true },
  ];

  return (
    <div
      className="bill-paper bg-white text-black"
      style={{ fontFamily: "Arial, Helvetica, sans-serif", width: "100%" }}
    >
      <div className="border-2 border-black">
        {/* GST - INVOICE tab */}
        <div className="flex justify-center">
          <div className="border border-t-0 border-black px-3 py-0.5 text-[13px] font-bold tracking-wide">
            GST - INVOICE
          </div>
        </div>

        {/* Header */}
        <div className="px-2 pb-1 text-center">
          <div className="text-[44px] font-bold leading-tight tracking-tight">
            {settings.companyName}
          </div>
          <div className="text-[14px] font-bold leading-snug">{settings.tagline}</div>
          <div className="mt-0.5 text-[14px]">{settings.addressLine}</div>
          <div className="mt-0.5 text-[15px] font-bold">
            Prop. {settings.propName} : {settings.propPhone},
            <span className="ml-4">GST NO. : {settings.gstin}</span>
          </div>
        </div>

        {/* To / Invoice block — divider at 53% as on the paper form */}
        <div className="flex border-t border-black">
          <div className="flex w-[52.7%] flex-col border-r border-black">
            <div className="px-1.5 pt-1 text-[12.5px]" style={{ lineHeight: "22px" }}>
              <div>To,</div>
              {/* Ruled writing lines under the name and address, like the
                  printed form: one rule under each 22px line of text. */}
              <div
                style={{
                  minHeight: "66px",
                  backgroundImage:
                    "repeating-linear-gradient(to bottom, transparent 0, transparent 21px, rgba(0,0,0,0.9) 21px, rgba(0,0,0,0.9) 22px)",
                }}
              >
                <div>
                  M/s. <span className="font-bold">{bill.companyName}</span>
                </div>
                <div className="whitespace-pre-line">{bill.address}</div>
              </div>
            </div>
            <div className="mt-auto border-t border-black px-1.5 py-1.5 text-[12.5px] leading-relaxed">
              <div className="flex">
                <span className="w-[58%]">GSTIN NO.: {bill.gstin}</span>
                <span>Code No.: {bill.codeNo}</span>
              </div>
              <div>PAN NO.: {bill.panNo}</div>
            </div>
          </div>
          <div className="flex w-[47.3%] flex-col text-[12.5px]">
            <div className="px-1.5 pt-1" style={{ lineHeight: "27px" }}>
              <div className="flex justify-between">
                <span>Invoice No. {bill.invoiceNo || ""}</span>
                <span>Date : {formatBillDate(bill.invoiceDate)}</span>
              </div>
              <div className="flex justify-between">
                <span>Challan No.: {bill.challanNo}</span>
                <span>Date : {formatBillDate(bill.challanDate)}</span>
              </div>
              <div className="flex justify-between">
                <span>P.O.No.: {bill.poNo}</span>
                <span>Date : {formatBillDate(bill.poDate)}</span>
              </div>
            </div>
            <div className="mt-auto border-t border-black px-1.5 py-1">
              <div className="text-[11px] font-bold">Terms &amp; Delivery :</div>
              <div className="whitespace-pre-line text-[10px] leading-snug">
                {settings.terms}
              </div>
            </div>
          </div>
        </div>

        {/* Items + totals table. PARTS bills follow paper Bill 70 (a
            spreadsheet print): one AMOUNT column in plain decimals, a
            rule under every item row, the bank block beside SUB TOTAL
            and no Rs-in-Words row. Packing bills keep the printed-form
            table below, unchanged. */}
        {bill.billType === "PARTS" ? (
          <PartsTable totals={totals} totalRows={totalRows} />
        ) : (
        <table className="w-full border-collapse text-[13px]" style={{ tableLayout: "fixed" }}>
          <colgroup>
            <col style={{ width: "3.3%" }} />
            <col style={{ width: "45.7%" }} />
            <col style={{ width: "11.9%" }} />
            <col style={{ width: "10.8%" }} />
            <col style={{ width: "11.2%" }} />
            <col style={{ width: "13.1%" }} />
            <col style={{ width: "4%" }} />
          </colgroup>
          <thead>
            <tr className="border-t border-black">
              <th className="border-r border-black px-0.5 py-1 text-center align-middle text-[11px] leading-tight">
                Sr.
                <br />
                No.
              </th>
              <th className="border-r border-black px-1 py-1 text-center align-middle">
                Description of Goods
              </th>
              <th className="border-r border-black px-0.5 py-1 text-center align-middle text-[12px]">
                HSN Code
              </th>
              <th className="border-r border-black px-0.5 py-1 text-center align-middle text-[12px] leading-tight">
                QTY.
                <br />
                (Nos.)
              </th>
              <th className="border-r border-black px-1 py-1 text-center align-middle">RATE</th>
              <th colSpan={2} className="px-0.5 py-0.5 text-center align-middle text-[12px] leading-tight">
                AMOUNT
                <div className="mt-0.5 flex border-t border-black">
                  <span className="w-[66%] border-r border-black py-0.5">RS.</span>
                  <span className="w-[34%] py-0.5">PS.</span>
                </div>
              </th>
            </tr>
          </thead>
          <tbody>
            {totals.lines.map((line, i) => {
              const rate = splitPaise(line.item.ratePaise);
              return (
                <tr key={i} className="border-t border-transparent">
                  <td className="border-r border-black px-0.5 py-1 text-center align-top">
                    {i + 1}
                  </td>
                  <td className="border-r border-black px-2 py-1 align-top">
                    {itemLabel(line.item)}
                  </td>
                  <td className="border-r border-black px-0.5 py-1 text-center align-top">
                    {line.item.hsn}
                  </td>
                  <td className="border-r border-black px-1 py-1 text-right align-top">
                    {line.item.qty}
                  </td>
                  <td className="border-r border-black px-1 py-1 text-right align-top">
                    {rate.ps > 0
                      ? `${rate.rs}.${String(rate.ps).padStart(2, "0")}`
                      : rate.rs}
                  </td>
                  <RsPs paise={line.amountPaise} />
                </tr>
              );
            })}
            {/* Filler keeps the tall empty body of the paper bill */}
            <tr>
              <td className="border-r border-black" style={{ height: `${Math.max(130, 288 - totals.lines.length * 26)}px` }} />
              <td className="border-r border-black" />
              <td className="border-r border-black" />
              <td className="border-r border-black" />
              <td className="border-r border-black" />
              <td />
              <td className="border-l border-black" />
            </tr>
            {totalRows.map((row, i) => (
              <tr key={row.label} className="border-t border-black">
                {i === 0 && (
                  <>
                    <td rowSpan={4} className="border-r border-black" />
                    <td rowSpan={4} className="border-r border-black" />
                    <td rowSpan={4} className="border-r border-black" />
                  </>
                )}
                {i === 4 && (
                  <>
                    <td colSpan={2} rowSpan={3} className="border-r border-black px-1.5 py-1 align-top">
                      <span className="text-[12.5px]">Rs.in Words : </span>
                      <span className="text-[12.5px] font-bold">
                        {amountInWords(totals.grandTotalPaise)}
                      </span>
                    </td>
                    <td rowSpan={3} className="border-r border-black" />
                  </>
                )}
                <td
                  className={`border-r border-black px-1.5 py-1 font-bold ${row.bold ? "text-[13.5px]" : ""}`}
                  colSpan={2}
                >
                  {row.label}
                  {row.pct && <span className="float-right">{row.pct}</span>}
                </td>
                {row.paise !== null ? (
                  <RsPs paise={row.paise} bold={row.bold} />
                ) : (
                  <>
                    <td className="border-l border-black" />
                    <td className="border-l border-black" />
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        )}

        {/* Declaration / For — divider at 60.8%, aligned with the totals
            block above, as on the paper form */}
        <div className="flex border-t border-black" style={{ minHeight: "148px" }}>
          <div className="w-[60.8%] px-1.5 py-1 text-[8px] leading-snug">
            {settings.declaration}
          </div>
          <div className="flex w-[39.2%] flex-col border-l border-black px-1.5 py-1 text-center">
            <div className="text-[13px] font-bold">For {settings.companyName}</div>
            <div className="mt-auto pr-6 text-right text-[12.5px]">Proprietor</div>
          </div>
        </div>
      </div>
    </div>
  );
}

type TotalRow = { label: string; pct: string; paise: number | null; bold?: boolean };

/** The goods + totals table for PARTS bills, drawn after paper Bill 70:
    single AMOUNT (RS.) column, amounts in plain sheet decimals, every
    item row ruled, bank block beside SUB TOTAL, a blank row where the
    unused GST row sits, "-" for nil forwarding, no Rs-in-Words row. */
function PartsTable({
  totals,
  totalRows,
}: {
  totals: BillTotals;
  totalRows: TotalRow[];
}) {
  const amtCls = "px-1 py-1 text-right align-top";
  return (
    <table className="w-full border-collapse text-[13px]" style={{ tableLayout: "fixed" }}>
      <colgroup>
        <col style={{ width: "5%" }} />
        <col style={{ width: "37%" }} />
        <col style={{ width: "12%" }} />
        <col style={{ width: "16%" }} />
        <col style={{ width: "15%" }} />
        <col style={{ width: "15%" }} />
      </colgroup>
      <thead>
        <tr className="border-t border-black">
          <th className="border-r border-black px-0.5 py-1 text-center align-middle text-[12px]">
            Sr. No.
          </th>
          <th className="border-r border-black px-1 py-1 text-left align-middle">
            Description of Goods
          </th>
          <th className="border-r border-black px-0.5 py-1 text-center align-middle text-[12px]">
            HSN Code
          </th>
          <th className="border-r border-black px-0.5 py-1 text-center align-middle text-[12px]">
            QTY. (Nos.)
          </th>
          <th className="border-r border-black px-1 py-1 text-center align-middle">RATE</th>
          <th className="px-1 py-1 text-center align-middle">AMOUNT</th>
        </tr>
        <tr className="border-t border-black">
          <th className="border-r border-black" />
          <th className="border-r border-black" />
          <th className="border-r border-black" />
          <th className="border-r border-black" />
          <th className="border-r border-black" />
          <th className="px-1 py-0.5 text-left align-middle text-[12px]">RS.</th>
        </tr>
      </thead>
      <tbody>
        {totals.lines.map((line, i) => (
          <tr key={i} className="border-t border-black">
            <td className="border-r border-black px-1 py-1 text-right align-bottom">{i + 1}</td>
            <td className="border-r border-black px-2 py-1 align-top">{itemLabel(line.item)}</td>
            <td className="border-r border-black px-0.5 py-1 text-center align-bottom">
              {line.item.hsn}
            </td>
            <td className="border-r border-black px-1 py-1 text-right align-top">
              {line.item.qty}
            </td>
            <td className="border-r border-black px-1 py-1 text-right align-top">
              {paiseToSheet(line.item.ratePaise)}
            </td>
            <td className={amtCls}>{paiseToSheet(line.amountPaise)}</td>
          </tr>
        ))}
        {totalRows.map((row, i) => (
          <tr key={row.label} className="border-t border-black">
            {i === 0 && (
              <td rowSpan={2} colSpan={3} className="border-r border-black px-1.5 py-1 align-top">
                {PARTS_BANK_LINES.map((line) => (
                  <div key={line} className="text-[11.5px] leading-snug">
                    {line}
                  </div>
                ))}
              </td>
            )}
            {i === 2 && <td rowSpan={5} colSpan={3} className="border-r border-black" />}
            <td
              colSpan={2}
              className={`border-r border-black px-1.5 py-1 font-bold ${row.bold ? "text-[13.5px]" : ""}`}
            >
              {row.label}
              {row.pct && <span> {row.pct.replace(" %", "%")}</span>}
            </td>
            <td className={`${amtCls} align-middle ${row.bold ? "font-bold" : ""}`}>
              {row.paise !== null
                ? paiseToSheet(row.paise)
                : row.label === "Forwarding Charges"
                  ? "-"
                  : ""}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Renders the bill at its natural 760px design width and scales it down to
 * fit the phone screen, so the paper layout never squashes or scrolls
 * sideways. Print CSS resets the scale so printing uses the full A4 width.
 */
export function ScaledBillPaper(props: {
  settings: PdfSettings;
  bill: PdfBill;
  totals: BillTotals;
}) {
  const outerRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.45);
  const [height, setHeight] = useState(340);

  useEffect(() => {
    const measure = () => {
      const w = outerRef.current?.clientWidth ?? 0;
      const h = innerRef.current?.offsetHeight ?? 0;
      if (w > 0) {
        const s = Math.min(1, w / 760);
        setScale(s);
        if (h > 0) setHeight(Math.ceil(h * s));
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (outerRef.current) ro.observe(outerRef.current);
    if (innerRef.current) ro.observe(innerRef.current);
    return () => ro.disconnect();
  }, []);

  return (
    <div
      ref={outerRef}
      className="bill-scale-outer overflow-hidden"
      style={{ height: `${height}px` }}
    >
      <div
        ref={innerRef}
        className="bill-scale-inner origin-top-left"
        style={{ width: "760px", transform: `scale(${scale})` }}
      >
        <BillPaper {...props} />
      </div>
    </div>
  );
}
