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
  memberTier?: string | null;
  deliveryPhone?: string | null;
  deliveryAddress?: string | null;
  deliveryState?: string | null;
  deliveryLandmark?: string | null;
  courier?: string | null;
  trackingReference?: string | null;
  note?: string | null;
  items: PharmacyReceiptItem[];
};

type ReceiptTotals = {
  subtotalHealth: number;
  rebateHealth: number;
  itemCount: number;
};

const PAGE = { width: 210, height: 297, left: 16, right: 194 };

function numeric(value: number) {
  return Number.isFinite(Number(value)) ? Number(value) : 0;
}

function formatNumber(value: number) {
  return new Intl.NumberFormat("en-NG", {
    maximumFractionDigits: 2,
    minimumFractionDigits: Number.isInteger(numeric(value)) ? 0 : 2,
  }).format(numeric(value));
}

function moneyInNaira(health: number) {
  const naira = Math.max(0, numeric(health)) * HEALTH_TO_NAIRA;
  return `₦${new Intl.NumberFormat("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(naira)}`;
}

function moneyInNairaPdf(health: number) {
  const naira = Math.max(0, numeric(health)) * HEALTH_TO_NAIRA;
  return `NGN ${new Intl.NumberFormat("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(naira)}`;
}

function moneyInHealth(health: number) {
  return `${formatNumber(health)} Health`;
}

function combinedTotal(health: number) {
  return `${moneyInHealth(health)} (${moneyInNaira(health)})`;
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

function printedAt() {
  return dateLabel(new Date().toISOString());
}

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function receiptTotals(receipt: PharmacyReceipt): ReceiptTotals {
  const subtotalHealth = receipt.items.reduce(
    (sum, item) => sum + Math.max(0, numeric(item.lineTotalHealth)),
    0,
  );
  return {
    subtotalHealth,
    rebateHealth: Math.max(0, subtotalHealth - numeric(receipt.totalHealth)),
    itemCount: receipt.items.reduce(
      (sum, item) => sum + Math.max(0, numeric(item.quantity)),
      0,
    ),
  };
}

function metadataRows(receipt: PharmacyReceipt) {
  const address = receipt.deliveryAddress || "-";
  const locality = [receipt.deliveryState, receipt.deliveryLandmark].filter(Boolean).join(" / ") || "-";
  const courier = [receipt.courier, receipt.trackingReference].filter(Boolean).join(" / ") || "-";

  return [
    ["Order number", receipt.orderNumber],
    ["Member", receipt.memberName || "Sure Health member"],
    ["Email", receipt.memberEmail || "-"],
    ["Phone", receipt.memberPhone || "-"],
    ["Plan", receipt.memberTier ? receipt.memberTier[0].toUpperCase() + receipt.memberTier.slice(1) : "-"],
    ["Placed", dateLabel(receipt.createdAt)],
    ["Fulfilment", receipt.fulfilment === "delivery" ? "Delivery" : "Hospital pickup"],
    ["Status", receipt.status || "Paid"],
    ["Total", combinedTotal(receipt.totalHealth)],
    ["Delivery phone", receipt.fulfilment === "delivery" ? receipt.deliveryPhone || "-" : "-"],
    ["Delivery address", receipt.fulfilment === "delivery" ? address : "-"],
    ["State / landmark", receipt.fulfilment === "delivery" ? locality : "-"],
    ["Courier / waybill", courier],
    ["Member note", receipt.note || "-"],
  ] as Array<[string, string]>;
}

function verifiedHospitalPhone() {
  const phone = HOSPITAL.phone?.trim();
  if (!phone || /0{4,}/.test(phone.replace(/\D/g, ""))) return null;
  return phone;
}

function letterheadHtml(receipt: PharmacyReceipt) {
  const phone = verifiedHospitalPhone();
  const address = HOSPITAL.address;
  const reference = receipt.transactionId
    ? `<p class="reference">Ref ${escapeHtml(receipt.transactionId)}</p>`
    : `<p class="reference">Transaction reference not linked</p>`;

  return `
    <header class="letterhead">
      <div class="hospital-block">
        <p class="brand">SURE HEALTH</p>
        <h1>${escapeHtml(HOSPITAL.name)}</h1>
        <p class="hospital-address">${escapeHtml(address)}</p>
        ${phone ? `<p>Phone ${escapeHtml(phone)}</p>` : ""}
        <p>${escapeHtml(HOSPITAL.email)}</p>
      </div>
      <div class="record-block">
        <p class="record-title">DESK RECORD</p>
        ${reference}
        <p>Printed ${escapeHtml(printedAt())}</p>
      </div>
    </header>
    <h2 class="order-heading">Pharmacy order ${escapeHtml(receipt.orderNumber)}</h2>
  `;
}

function itemTableHtml(items: PharmacyReceiptItem[]) {
  const rows = items.map((item) => `
    <tr>
      <td class="qty">${escapeHtml(formatNumber(item.quantity))}</td>
      <td class="description">${escapeHtml(item.name)}</td>
      <td class="price">${escapeHtml(moneyInNaira(item.unitPriceHealth))}</td>
      <td class="amount">${escapeHtml(moneyInNaira(item.lineTotalHealth))}</td>
    </tr>
  `).join("");

  return `
    <table class="items-table" aria-label="Pharmacy order items">
      <colgroup>
        <col class="qty-col" />
        <col class="description-col" />
        <col class="price-col" />
        <col class="amount-col" />
      </colgroup>
      <thead>
        <tr><th>QTY</th><th>DESCRIPTION</th><th>PRICE</th><th>AMOUNT</th></tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function metadataHtml(receipt: PharmacyReceipt) {
  return `
    <table class="meta-table" aria-label="Order details">
      <tbody>
        ${metadataRows(receipt).map(([label, value]) => `
          <tr>
            <th scope="row">${escapeHtml(label)}</th>
            <td>${escapeHtml(value)}</td>
          </tr>
        `).join("")}
      </tbody>
    </table>
  `;
}

function totalsHtml(receipt: PharmacyReceipt, totals: ReceiptTotals) {
  return `
    <section class="totals" aria-label="Payment summary">
      <div class="total-row"><span>Subtotal</span><strong>${escapeHtml(moneyInNaira(totals.subtotalHealth))}</strong></div>
      <div class="total-row"><span>Rebates</span><strong>${escapeHtml(moneyInNaira(totals.rebateHealth))}</strong></div>
      <div class="total-row grand-total"><span>Total</span><strong>${escapeHtml(moneyInNaira(receipt.totalHealth))}</strong></div>
      <p class="payment-method">Paid with Health wallet: ${escapeHtml(combinedTotal(receipt.totalHealth))}</p>
      <p class="item-count">${escapeHtml(formatNumber(totals.itemCount))} item(s) · Payment received</p>
    </section>
  `;
}

function qrHtml(receipt: PharmacyReceipt, qrDataUrl?: string | null) {
  if (!qrDataUrl) return "";
  return `
    <section class="qr-section">
      <img src="${qrDataUrl}" width="512" height="512" alt="Order QR code for ${escapeHtml(receipt.orderNumber)}" />
      <div>
        <p>Scan at reception</p>
        <strong>${escapeHtml(receipt.orderNumber)}</strong>
      </div>
    </section>
  `;
}

function printStyles() {
  return `
    * { box-sizing: border-box; }
    @page { size: A4; margin: 13mm; }
    html, body { margin: 0; padding: 0; background: #fff; color: #2a2318; }
    body {
      font-family: Georgia, "Times New Roman", serif;
      font-size: 12px;
      line-height: 1.42;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    .record { width: 100%; max-width: 184mm; margin: 0 auto; }
    .letterhead {
      display: grid;
      grid-template-columns: minmax(0,1fr) minmax(54mm,auto);
      align-items: start;
      gap: 12mm;
      border-bottom: 2px solid #2a2318;
      padding-bottom: 10px;
      margin-bottom: 14px;
    }
    .brand { margin: 0 0 3px; font-size: 10px; }
    .hospital-block h1 { margin: 0; font-size: 20px; font-weight: 500; line-height: 1.2; }
    .hospital-block p { margin: 2px 0 0; }
    .hospital-address { max-width: 112mm; margin-top: 6px !important; }
    .record-block { text-align: right; font-size: 11px; }
    .record-block p { margin: 2px 0 0; }
    .record-title { font-size: 10px; letter-spacing: .06em; }
    .order-heading { font-size: 17px; font-weight: 500; margin: 0 0 8px; }
    .meta-table { width: 100%; border-collapse: collapse; font-size: 12px; table-layout: fixed; }
    .meta-table th { width: 32%; text-align: left; font-weight: 400; padding: 3px 14px 3px 0; vertical-align: top; }
    .meta-table td { width: 68%; text-align: left; font-weight: 400; padding: 3px 0; vertical-align: top; overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
    .items-table { width: 100%; margin-top: 13px; border-collapse: collapse; table-layout: fixed; font-size: 11.5px; }
    .items-table .qty-col { width: 9%; }
    .items-table .description-col { width: 45%; }
    .items-table .price-col { width: 23%; }
    .items-table .amount-col { width: 23%; }
    .items-table thead th { padding: 7px 6px 7px 0; border-top: 1px solid #2a2318; border-bottom: 1px solid #2a2318; font-size: 10px; font-weight: 600; }
    .items-table thead th:first-child, .items-table thead th:nth-child(2) { text-align: left; }
    .items-table thead th:nth-child(n+3) { text-align: right; }
    .items-table tbody td { border-bottom: 1px solid #e4d5c0; padding: 7px 6px 7px 0; vertical-align: top; }
    .items-table td.qty { text-align: left; }
    .items-table td.description { text-align: left; padding-right: 12px; overflow-wrap: anywhere; }
    .items-table td.price, .items-table td.amount { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .totals { width: min(100%, 88mm); margin: 13px 0 0 auto; }
    .total-row { display: flex; justify-content: space-between; gap: 16px; padding: 3px 0; }
    .total-row strong { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .grand-total { margin-top: 3px; padding-top: 7px; border-top: 1px solid #2a2318; font-size: 16px; font-weight: 700; }
    .payment-method, .item-count { margin: 5px 0 0; text-align: right; font-size: 11px; }
    .qr-section { display: flex; align-items: center; justify-content: flex-end; gap: 12px; margin-top: 16px; page-break-inside: avoid; }
    .qr-section img { width: 34mm; height: 34mm; object-fit: contain; image-rendering: pixelated; }
    .qr-section p { margin: 0 0 4px; font-size: 11px; }
    .qr-section strong { font-family: "Courier New", monospace; font-size: 11px; }
    .member-note { margin-top: 12px; border-top: 1px solid #e4d5c0; padding-top: 7px; overflow-wrap: anywhere; }
    tr, .total-row { break-inside: avoid; }
    @media screen {
      body { background: #f5f1ea; padding: 18px; }
      .record { background: #fff; max-width: 210mm; min-height: 297mm; padding: 13mm; box-shadow: 0 1px 5px rgba(0,0,0,.12); }
    }
    @media print {
      .record { max-width: none; padding: 0; }
      body { font-size: 11pt; }
    }
    @media (max-width: 640px) {
      body { padding: 8px; }
      .record { min-height: auto; padding: 18px 14px; }
      .letterhead { grid-template-columns: minmax(0,1fr); gap: 8px; }
      .record-block { text-align: left; }
      .items-table { font-size: 10px; }
      .items-table thead th { font-size: 9px; }
      .items-table td.price, .items-table td.amount { font-size: 9px; }
      .meta-table th { width: 36%; }
      .meta-table td { width: 64%; }
    }
  `;
}

/**
 * Opens an A4 desk record using the hospital's existing letterhead.
 * The QR is supplied by the existing QR generator and remains unchanged.
 */
export function printPharmacyReceipt(receipt: PharmacyReceipt, qrDataUrl?: string | null) {
  const popup = window.open("", "_blank", "popup,width=980,height=1200");
  if (!popup) return false;
  popup.opener = null;

  const totals = receiptTotals(receipt);
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Desk record ${escapeHtml(receipt.orderNumber)}</title>
  <style>${printStyles()}</style>
</head>
<body>
  <main class="record">
    ${letterheadHtml(receipt)}
    ${metadataHtml(receipt)}
    ${itemTableHtml(receipt.items)}
    ${totalsHtml(receipt, totals)}
    ${qrHtml(receipt, qrDataUrl)}
    ${receipt.note ? `<p class="member-note"><strong>Member note:</strong> ${escapeHtml(receipt.note)}</p>` : ""}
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
 * Downloads an A4 PDF desk record with a label/value metadata block and a
 * true four-column receipt table. Numeric columns are consistently right-aligned.
 */
export async function downloadPharmacyReceipt(
  receipt: PharmacyReceipt,
  filename: string,
  qrDataUrl?: string | null,
) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const left = PAGE.left;
  const right = PAGE.right;
  const contentWidth = right - left;
  const totals = receiptTotals(receipt);
  let y = 16;

  const line = (thickness = 0.25) => {
    doc.setDrawColor(42, 35, 24);
    doc.setLineWidth(thickness);
    doc.line(left, y, right, y);
  };

  const ensureSpace = (height: number, repeatTableHeader = false) => {
    if (y + height > 276) {
      doc.addPage();
      y = 18;
      doc.setFont("times", "normal");
      doc.setFontSize(10);
      doc.text(`Pharmacy order ${receipt.orderNumber} (continued)`, left, y);
      y += 6;
      line();
      y += 7;
      if (repeatTableHeader) drawTableHeader();
    }
  };

  const drawTableHeader = () => {
    doc.setFont("times", "bold");
    doc.setFontSize(9);
    doc.text("QTY", left, y);
    doc.text("DESCRIPTION", left + 15, y);
    doc.text("PRICE", right - 41, y, { align: "right" });
    doc.text("AMOUNT", right, y, { align: "right" });
    y += 3;
    doc.setDrawColor(42, 35, 24);
    doc.setLineWidth(0.25);
    doc.line(left, y, right, y);
    y += 5;
    doc.setFont("times", "normal");
    doc.setFontSize(9);
  };

  const brand = "SURE HEALTH";
  doc.setFont("times", "normal");
  doc.setFontSize(9);
  doc.text(brand, left, y);
  doc.setFontSize(9);
  doc.text("DESK RECORD", right, y, { align: "right" });
  y += 6;

  const hospitalLines = doc.splitTextToSize(HOSPITAL.name, 112) as string[];
  doc.setFontSize(16);
  doc.text(hospitalLines, left, y);
  doc.setFontSize(9);
  const phone = verifiedHospitalPhone();
  const headerDetails = [
    HOSPITAL.address,
    ...(phone ? [`Phone ${phone}`] : []),
    HOSPITAL.email,
  ];
  y += hospitalLines.length * 6 + 1;
  for (const detail of headerDetails) {
    const wrapped = doc.splitTextToSize(detail, 116) as string[];
    doc.text(wrapped, left, y);
    y += wrapped.length * 4.2;
  }

  const reference = receipt.transactionId || "Not linked";
  doc.setFontSize(9);
  doc.text(`Ref ${reference}`, right, 16, { align: "right" });
  doc.text(`Printed ${printedAt()}`, right, 21, { align: "right" });

  y += 4;
  line(0.5);
  y += 9;

  doc.setFontSize(14);
  doc.text(`Pharmacy order ${receipt.orderNumber}`, left, y);
  y += 8;

  const labelX = left;
  const valueX = left + 44;
  const valueWidth = right - valueX;
  doc.setFont("times", "normal");
  doc.setFontSize(10);
  for (const [label, value] of metadataRows(receipt)) {
    const valueLines = doc.splitTextToSize(value || "-", valueWidth) as string[];
    const rowHeight = Math.max(5.2, valueLines.length * 4.6);
    ensureSpace(rowHeight);
    doc.text(label, labelX, y);
    doc.text(valueLines, valueX, y);
    y += rowHeight;
  }

  y += 4;
  ensureSpace(16);
  drawTableHeader();

  const qtyRight = left + 12;
  const descriptionX = left + 15;
  const descriptionWidth = 79;
  const priceRight = right - 41;
  const amountRight = right;
  doc.setFont("times", "normal");
  doc.setFontSize(9);

  for (const item of receipt.items) {
    const descriptionLines = doc.splitTextToSize(item.name, descriptionWidth) as string[];
    const rowHeight = Math.max(5, descriptionLines.length * 4.6) + 2;
    ensureSpace(rowHeight + 1, true);
    doc.text(formatNumber(item.quantity), qtyRight, y, { align: "right" });
    doc.text(descriptionLines, descriptionX, y);
    doc.text(moneyInNairaPdf(item.unitPriceHealth), priceRight, y, { align: "right" });
    doc.text(moneyInNairaPdf(item.lineTotalHealth), amountRight, y, { align: "right" });
    y += rowHeight;
    doc.setDrawColor(228, 213, 192);
    doc.setLineWidth(0.15);
    doc.line(left, y - 1, right, y - 1);
  }

  ensureSpace(40);
  y += 3;
  line();
  y += 7;
  const totalLabelX = right - 58;
  const totalValueX = right;
  const drawTotalRow = (label: string, value: string, bold = false, size = 10) => {
    doc.setFont("times", bold ? "bold" : "normal");
    doc.setFontSize(size);
    doc.text(label, totalLabelX, y);
    doc.text(value, totalValueX, y, { align: "right" });
    y += 6;
  };
  drawTotalRow("Subtotal", moneyInNairaPdf(totals.subtotalHealth));
  drawTotalRow("Rebates", moneyInNairaPdf(totals.rebateHealth));
  doc.setDrawColor(42, 35, 24);
  doc.line(totalLabelX, y - 2, right, y - 2);
  y += 3;
  drawTotalRow("TOTAL", moneyInNairaPdf(receipt.totalHealth), true, 14);
  doc.setFont("times", "normal");
  doc.setFontSize(9);
  doc.text(`Paid with Health wallet: ${formatNumber(receipt.totalHealth)} Health`, right, y, { align: "right" });
  y += 6;
  doc.text(`${formatNumber(totals.itemCount)} item(s) · Payment received`, right, y, { align: "right" });
  y += 7;

  if (qrDataUrl) {
    ensureSpace(42);
    const qrSize = 31;
    const qrX = right - qrSize;
    doc.addImage(qrDataUrl, "PNG", qrX, y, qrSize, qrSize);
    y += qrSize + 4;
    doc.setFontSize(8);
    doc.text("Scan at reception", right, y, { align: "right" });
    y += 4;
    doc.setFont("courier", "bold");
    doc.text(receipt.orderNumber, right, y, { align: "right" });
    y += 6;
  }

  if (receipt.note) {
    ensureSpace(12);
    doc.setFont("times", "normal");
    doc.setFontSize(9);
    const noteLines = doc.splitTextToSize(`Member note: ${receipt.note}`, contentWidth) as string[];
    doc.text(noteLines, left, y);
    y += noteLines.length * 4.5;
  }

  const safeFilename = filename.replace(/[^a-zA-Z0-9._-]/g, "-");
  doc.save(safeFilename);
}
