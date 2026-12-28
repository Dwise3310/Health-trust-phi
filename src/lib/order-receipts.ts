import { HEALTH_TO_NAIRA, HOSPITAL } from "@/lib/constants";

export type PharmacyReceiptItem = {
  sku?: string | null;
  name: string;
  quantity: number;
  unitPriceHealth: number;
  lineTotalHealth: number;
};

export type PharmacyReceipt = {
  orderNumber: string;
  transactionId?: string | null;
  createdAt: string;
  totalHealth: number;
  fulfilment: "pickup" | "delivery" | string;
  status?: string | null;
  memberName?: string | null;
  memberEmail?: string | null;
  memberPhone?: string | null;
  deliveryAddress?: string | null;
  deliveryState?: string | null;
  deliveryLandmark?: string | null;
  courier?: string | null;
  trackingReference?: string | null;
  note?: string | null;
  items: PharmacyReceiptItem[];
};

function moneyInNaira(health: number) {
  const naira = Math.max(0, Number(health) || 0) * HEALTH_TO_NAIRA;
  return `₦${new Intl.NumberFormat("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(naira)}`;
}

function moneyInHealth(health: number) {
  return `${new Intl.NumberFormat("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(health) || 0)} Health`;
}

function moneyInNairaPdf(health: number) {
  const naira = Math.max(0, Number(health) || 0) * HEALTH_TO_NAIRA;
  return `NGN ${new Intl.NumberFormat("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(naira)}`;
}

function dateLabel(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-NG", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function receiptTotals(receipt: PharmacyReceipt) {
  const subtotalHealth = receipt.items.reduce(
    (sum, item) => sum + Math.max(0, Number(item.lineTotalHealth) || 0),
    0,
  );
  return {
    subtotalHealth,
    discountHealth: Math.max(0, subtotalHealth - Number(receipt.totalHealth || 0)),
    itemCount: receipt.items.reduce(
      (sum, item) => sum + Math.max(0, Number(item.quantity) || 0),
      0,
    ),
  };
}

function metadataRows(receipt: PharmacyReceipt) {
  const rows: Array<[string, string]> = [
    ["Date", dateLabel(receipt.createdAt)],
    ["Member", receipt.memberName || "Sure Health member"],
  ];
  if (receipt.memberEmail) rows.push(["Email", receipt.memberEmail]);
  if (receipt.memberPhone) rows.push(["Phone", receipt.memberPhone]);
  rows.push(["Fulfilment", receipt.fulfilment === "delivery" ? "Delivery" : "Hospital pickup"]);
  if (receipt.fulfilment === "delivery") {
    if (receipt.deliveryAddress) rows.push(["Address", receipt.deliveryAddress]);
    if (receipt.deliveryLandmark) rows.push(["Landmark", receipt.deliveryLandmark]);
    if (receipt.deliveryState) rows.push(["State", receipt.deliveryState]);
  }
  if (receipt.courier) rows.push(["Courier", receipt.courier]);
  if (receipt.trackingReference) rows.push(["Waybill", receipt.trackingReference]);
  if (receipt.status) rows.push(["Order status", receipt.status]);
  return rows;
}

/**
 * Opens a compact 80mm pharmacy receipt for the browser's print dialogue.
 * Call synchronously from a user click so popup blockers can recognize it.
 */
export function printPharmacyReceipt(receipt: PharmacyReceipt, qrDataUrl?: string | null) {
  const popup = window.open("", "_blank", "popup,width=440,height=900");
  if (!popup) return false;

  popup.opener = null;

  const totals = receiptTotals(receipt);
  const items = receipt.items.map((item) => `
    <tr>
      <td class="qty">${escapeHtml(item.quantity)}</td>
      <td class="description">${escapeHtml(item.name)}</td>
      <td class="price">${escapeHtml(moneyInNaira(item.unitPriceHealth))}</td>
      <td class="amount">${escapeHtml(moneyInNaira(item.lineTotalHealth))}</td>
    </tr>
  `).join("");

  const meta = metadataRows(receipt).map(([label, value]) => `
    <div class="meta-row">
      <span class="meta-label">${escapeHtml(label)}</span>
      <span class="meta-value">${escapeHtml(value)}</span>
    </div>
  `).join("");

  const qr = qrDataUrl ? `
    <section class="qr-block">
      <img src="${qrDataUrl}" width="512" height="512" alt="QR code for order ${escapeHtml(receipt.orderNumber)}" />
      <p>Scan this code at reception</p>
      <strong>${escapeHtml(receipt.orderNumber)}</strong>
    </section>
  ` : "";

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Pharmacy receipt ${escapeHtml(receipt.orderNumber)}</title>
  <style>
    * { box-sizing: border-box; }
    @page { size: 80mm auto; margin: 4mm; }
    html, body { margin: 0; padding: 0; background: #fff; color: #171717; }
    body {
      width: 72mm;
      margin: 0 auto;
      font: 11px/1.35 Arial, Helvetica, sans-serif;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .receipt { width: 100%; padding: 2mm 0 4mm; }
    .brand { text-align: center; padding-bottom: 3mm; border-bottom: 1px dashed #555; }
    .brand-name { margin: 0; font-size: 15px; font-weight: 700; }
    .hospital { margin: 2px 0 0; font-size: 10px; }
    .receipt-title { margin: 3mm 0 2mm; text-align: center; font-size: 12px; font-weight: 700; letter-spacing: .04em; }
    .reference-line { display: flex; justify-content: space-between; gap: 3mm; padding: 2mm 0 3mm; border-bottom: 1px dashed #777; font-size: 9px; font-weight: 700; }
    .reference-line span { min-width: 0; overflow-wrap: anywhere; }
    .meta { padding: 2mm 0 3mm; border-bottom: 1px dashed #777; }
    .meta-row { display: flex; justify-content: space-between; gap: 3mm; margin: 1mm 0; align-items: flex-start; }
    .meta-label { flex: 0 0 20mm; color: #555; }
    .meta-value { flex: 1; text-align: right; overflow-wrap: anywhere; font-weight: 600; }
    table { width: 100%; table-layout: fixed; border-collapse: collapse; margin-top: 3mm; font-size: 9px; }
    col.qty { width: 8%; }
    col.description { width: 38%; }
    col.price { width: 25%; }
    col.amount { width: 29%; }
    thead th { padding: 1.5mm 0; border-bottom: 1px solid #222; font-size: 8px; text-align: right; }
    thead th:first-child, thead th:nth-child(2) { text-align: left; }
    tbody td { padding: 2mm 0; border-bottom: 1px dotted #bbb; vertical-align: top; }
    td.qty { text-align: left; padding-right: 1mm; }
    td.description { text-align: left; padding-right: 1.5mm; overflow-wrap: anywhere; }
    td.price, td.amount { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .totals { margin-top: 3mm; padding-top: 2mm; border-top: 1px dashed #555; }
    .total-row { display: flex; justify-content: space-between; gap: 4mm; margin: 1.5mm 0; }
    .total-row strong { font-variant-numeric: tabular-nums; }
    .grand-total { margin-top: 2mm; padding-top: 2mm; border-top: 1px solid #222; font-size: 14px; font-weight: 700; }
    .payment { margin-top: 2mm; text-align: center; font-size: 9px; color: #444; }
    .qr-block { margin: 5mm auto 0; padding-top: 3mm; border-top: 1px dashed #777; text-align: center; }
    .qr-block img { display: block; width: 38mm; height: 38mm; margin: 0 auto 2mm; image-rendering: pixelated; }
    .qr-block p { margin: 0 0 1mm; color: #555; font-size: 9px; }
    .qr-block strong { font-family: "Courier New", monospace; font-size: 10px; }
    .note { margin-top: 4mm; padding-top: 2mm; border-top: 1px dashed #aaa; font-size: 9px; text-align: center; }
    @media screen {
      body { padding: 8mm 0; }
      .receipt { padding: 5mm; border: 1px solid #ddd; }
    }
    @media print {
      body { width: 72mm; }
      .receipt { padding: 0; }
      tr, .meta-row, .totals { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <main class="receipt">
    <header class="brand">
      <p class="brand-name">${escapeHtml(HOSPITAL.program)}</p>
      <p class="hospital">${escapeHtml(HOSPITAL.name)}</p>
    </header>
    <h1 class="receipt-title">PHARMACY RECEIPT</h1>
    <div class="reference-line">
      <span>INVOICE: ${escapeHtml(receipt.orderNumber)}</span>
      ${receipt.transactionId ? `<span>TRANS ID: ${escapeHtml(receipt.transactionId)}</span>` : ""}
    </div>
    <section class="meta">${meta}</section>
    <table aria-label="Pharmacy order items">
      <colgroup><col class="qty" /><col class="description" /><col class="price" /><col class="amount" /></colgroup>
      <thead><tr><th>QTY</th><th>DESCRIPTION</th><th>PRICE</th><th>AMOUNT</th></tr></thead>
      <tbody>${items}</tbody>
    </table>
    <section class="totals">
      <div class="total-row"><span>Subtotal</span><strong>${escapeHtml(moneyInNaira(totals.subtotalHealth))}</strong></div>
      <div class="total-row"><span>Rebates</span><strong>${escapeHtml(moneyInNaira(totals.discountHealth))}</strong></div>
      <div class="total-row grand-total"><span>Total</span><strong>${escapeHtml(moneyInNaira(receipt.totalHealth))}</strong></div>
      <p class="payment">Paid with Health wallet · ${escapeHtml(moneyInHealth(receipt.totalHealth))}</p>
      <p class="payment">${totals.itemCount} item(s) · Payment received</p>
    </section>
    ${qr}
    ${receipt.note ? `<p class="note">Member note: ${escapeHtml(receipt.note)}</p>` : ""}
    <p class="note">Keep this receipt. Present the order number or QR code at reception.</p>
  </main>
  <script>
    window.addEventListener("load", function () {
      window.setTimeout(function () { window.focus(); window.print(); }, 250);
    });
  </script>
</body>
</html>`;

  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  return true;
}

/**
 * Downloads a narrow receipt PDF with genuine aligned columns and a scannable
 * order QR, rather than a text dump of table cells.
 */
export async function downloadPharmacyReceipt(
  receipt: PharmacyReceipt,
  filename: string,
  qrDataUrl?: string | null,
) {
  const { jsPDF } = await import("jspdf");
  const width = 80;
  const left = 4;
  const right = 76;
  const measure = new jsPDF({ unit: "mm", format: [width, 500] });
  const descriptionWidth = 28;
  const preparedItems = receipt.items.map((item) => {
    const nameLines = measure.splitTextToSize(item.name, descriptionWidth) as string[];
    const rowHeight = Math.max(5, nameLines.length * 4.1) + 2.5;
    return { ...item, nameLines, rowHeight };
  });

  const meta = metadataRows(receipt).map(([label, value]) => {
    const lines = measure.splitTextToSize(`${label}: ${value}`, 70) as string[];
    return { lines, height: Math.max(4.5, lines.length * 4.1) + 1.2 };
  });
  const totals = receiptTotals(receipt);
  const estimatedHeight =
    24 +
    meta.reduce((sum, row) => sum + row.height, 0) +
    16 +
    preparedItems.reduce((sum, item) => sum + item.rowHeight, 0) +
    35 +
    (qrDataUrl ? 42 : 0) +
    (receipt.note ? 10 : 0) +
    10;

  const pageHeight = Math.max(145, Math.ceil(estimatedHeight));
  const doc = new jsPDF({ unit: "mm", format: [width, pageHeight], compress: true });
  let y = 8;

  const hospitalLines = doc.splitTextToSize(HOSPITAL.name, 70) as string[];
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text(HOSPITAL.program, width / 2, y, { align: "center" });
  y += 5;
  doc.setFontSize(9);
  doc.text(hospitalLines, width / 2, y, { align: "center" });
  y += hospitalLines.length * 4.1 + 3;
  doc.setDrawColor(45, 45, 45);
  doc.setLineWidth(0.25);
  doc.line(left, y, right, y);
  y += 5;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("PHARMACY RECEIPT", width / 2, y, { align: "center" });
  y += 6;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.7);
  doc.text(`INVOICE: ${receipt.orderNumber}`, left, y);
  if (receipt.transactionId) {
    const transactionLines = doc.splitTextToSize(`TRANS ID: ${receipt.transactionId}`, 31) as string[];
    doc.text(transactionLines, right, y, { align: "right" });
    y += Math.max(4, transactionLines.length * 3.2);
  } else {
    y += 4;
  }
  doc.setLineWidth(0.25);
  doc.line(left, y, right, y);
  y += 4;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  for (const row of meta) {
    doc.text(row.lines, left, y);
    y += row.height;
  }
  y += 2;
  doc.setLineWidth(0.25);
  doc.line(left, y, right, y);
  y += 5;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.text("QTY", left, y);
  doc.text("DESCRIPTION", 12, y);
  doc.text("PRICE", 57, y, { align: "right" });
  doc.text("AMOUNT", right, y, { align: "right" });
  y += 4;
  doc.line(left, y, right, y);
  y += 4;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.2);
  for (const item of preparedItems) {
    doc.text(String(item.quantity), left, y);
    doc.text(item.nameLines, 12, y);
    doc.text(moneyInNairaPdf(item.unitPriceHealth), 57, y, { align: "right" });
    doc.text(moneyInNairaPdf(item.lineTotalHealth), right, y, { align: "right" });
    y += item.rowHeight;
    doc.setDrawColor(190, 190, 190);
    doc.setLineWidth(0.12);
    doc.line(left, y - 1.3, right, y - 1.3);
  }

  y += 2;
  doc.setDrawColor(45, 45, 45);
  doc.setLineWidth(0.25);
  doc.line(left, y, right, y);
  y += 5;

  doc.setFontSize(8);
  doc.setFont("helvetica", "normal");
  doc.text("Subtotal", left, y);
  doc.text(moneyInNairaPdf(totals.subtotalHealth), right, y, { align: "right" });
  y += 5;
  doc.text("Rebates", left, y);
  doc.text(moneyInNairaPdf(totals.discountHealth), right, y, { align: "right" });
  y += 3;
  doc.line(left, y, right, y);
  y += 6;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(11);
  doc.text("TOTAL", left, y);
  doc.text(moneyInNairaPdf(receipt.totalHealth), right, y, { align: "right" });
  y += 5;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.text(`Paid with Health wallet · ${moneyInHealth(receipt.totalHealth)}`, width / 2, y, { align: "center" });
  y += 4;
  doc.text(`${totals.itemCount} item(s) · Payment received`, width / 2, y, { align: "center" });
  y += 6;

  if (qrDataUrl) {
    doc.addImage(qrDataUrl, "PNG", (width - 30) / 2, y, 30, 30);
    y += 32;
    doc.setFontSize(7.5);
    doc.text("Scan at reception", width / 2, y, { align: "center" });
    y += 4;
    doc.setFont("courier", "bold");
    doc.text(receipt.orderNumber, width / 2, y, { align: "center" });
    y += 5;
  }

  if (receipt.note) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    const noteLines = doc.splitTextToSize(`Member note: ${receipt.note}`, 70) as string[];
    doc.text(noteLines, width / 2, y, { align: "center" });
    y += noteLines.length * 3.8 + 3;
  }

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.text("Keep this receipt. Present the order number or QR code at reception.", width / 2, y, {
    align: "center",
    maxWidth: 70,
  });

  const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, "-");
  doc.save(safeFilename);
}
