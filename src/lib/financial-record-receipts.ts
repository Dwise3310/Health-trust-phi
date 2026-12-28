export type FinancialRecord = {
  record_type: "withdrawal" | "deposit";
  record_id: string | null;
  internal_id: number;
  user_id: string | null;
  member: string;
  email: string;
  phone: string;
  account_id: string;
  amount: number;
  status: string;
  raw_status: string;
  created_at: string;
  handled_at: string | null;
  handled_by: string;
  bank_name: string;
  bank_account_name: string;
  bank_account: string;
  detail: string | null;
  note: string | null;
  transaction_id: string | null;
  ref_id: string | null;
};

function escapeHtml(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function timestamp(value: string | null) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("en-NG");
}

function money(value: number) {
  return `${new Intl.NumberFormat("en-NG", { maximumFractionDigits: 2 }).format(Number(value) || 0)} Health`;
}

function rows(record: FinancialRecord) {
  return [
    ["Record ID", record.record_id || "-"],
    ["Record type", record.record_type === "withdrawal" ? "Withdrawal" : "Deposit"],
    ["Status", record.status.toUpperCase()],
    ["Member", record.member],
    ["Email", record.email || "-"],
    ["Phone", record.phone || "-"],
    ["Funding account ID", record.account_id || "-"],
    ["Amount", money(record.amount)],
    ["Bank", record.bank_name || "-"],
    ["Account name", record.bank_account_name || "-"],
    ["Bank account number", record.bank_account || "-"],
    ["Wallet transaction", record.transaction_id || "-"],
    ["Created", timestamp(record.created_at)],
    ["Handled", timestamp(record.handled_at)],
    ["Handled by", record.handled_by || "-"],
    ["Details", record.detail || "-"],
    ["Admin note", record.note || "-"],
    ["Internal reference", record.ref_id || String(record.internal_id)],
  ] as Array<[string, string]>;
}

export function printFinancialRecord(record: FinancialRecord, qrDataUrl: string) {
  const title = record.record_type === "withdrawal" ? "Withdrawal record" : "Deposit record";
  const id = record.record_id || String(record.internal_id);
  const fields = rows(record).map(([label, value]) => `
    <tr>
      <th>${escapeHtml(label)}</th>
      <td>${escapeHtml(value)}</td>
    </tr>
  `).join("");
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escapeHtml(title)} · ${escapeHtml(id)}</title>
<style>
*{box-sizing:border-box}
@page{size:A4;margin:14mm}
body{margin:0;color:#2a2318;background:#fff;font:12px/1.45 Georgia,"Times New Roman",serif}
.record{max-width:182mm;margin:0 auto}
header{display:flex;justify-content:space-between;gap:14mm;border-bottom:2px solid #2a2318;padding-bottom:12px;margin-bottom:16px}
.brand{font-size:10px;letter-spacing:.1em;margin:0 0 4px}
h1{font-size:20px;font-weight:500;margin:0}
.sub{margin:4px 0 0;font-size:11px;color:#62584b}
.ref{text-align:right;font-size:10px;overflow-wrap:anywhere}
h2{font-size:17px;font-weight:500;margin:0 0 10px}
table{width:100%;border-collapse:collapse;table-layout:fixed}
th,td{border-bottom:1px solid #e4d5c0;text-align:left;padding:6px 10px 6px 0;vertical-align:top;overflow-wrap:anywhere}
th{width:32%;font-weight:400;color:#655b4e}
td{font-variant-numeric:tabular-nums}
.qr{display:flex;justify-content:flex-end;align-items:center;gap:12px;margin-top:18px;break-inside:avoid}
.qr img{width:34mm;height:34mm;object-fit:contain}
.qr p{margin:0 0 5px}
.qr strong{font-family:monospace;font-size:11px;overflow-wrap:anywhere}
@media screen{body{background:#f4ede3;padding:18px}.record{background:white;padding:14mm;min-height:297mm;box-shadow:0 1px 5px #0002}}
@media print{.record{max-width:none}}
</style>
</head>
<body>
<main class="record">
<header>
<div><p class="brand">SURE HEALTH · EASTERN RYSE SPECIALIST HOSPITAL</p><h1>${escapeHtml(title)}</h1><p class="sub">Official financial record</p></div>
<div class="ref"><p>Record ID</p><strong>${escapeHtml(id)}</strong><p>Printed ${escapeHtml(timestamp(new Date().toISOString()))}</p></div>
</header>
<h2>${escapeHtml(title)} details</h2>
<table><tbody>${fields}</tbody></table>
<div class="qr"><img src="${qrDataUrl}" alt="Scannable record QR"/><div><p>Scan at reception</p><strong>${escapeHtml(id)}</strong></div></div>
</main>
<script>window.addEventListener("load",()=>{window.focus();window.print()})</script>
</body></html>`;
  const popup = window.open("", "_blank", "popup,width=980,height=1200");
  if (!popup) return false;
  popup.opener = null;
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  return true;
}

export async function downloadFinancialRecord(
  record: FinancialRecord,
  filename: string,
  qrDataUrl: string,
) {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a4", compress: true });
  const left = 16;
  const right = 194;
  let y = 16;

  doc.setFont("times", "normal");
  doc.setFontSize(9);
  doc.text("SURE HEALTH · EASTERN RYSE SPECIALIST HOSPITAL", left, y);
  doc.text("FINANCIAL RECORD", right, y, { align: "right" });
  y += 8;
  doc.setFontSize(17);
  doc.text(record.record_type === "withdrawal" ? "Withdrawal record" : "Deposit record", left, y);
  y += 6;
  doc.setFontSize(9);
  doc.text(`Record ID: ${record.record_id || record.internal_id}`, left, y);
  doc.text(`Printed ${timestamp(new Date().toISOString())}`, right, y, { align: "right" });
  y += 5;
  doc.setDrawColor(42,35,24);
  doc.setLineWidth(0.45);
  doc.line(left,y,right,y);
  y += 8;

  doc.setFontSize(10);
  for (const [label,value] of rows(record)) {
    const labelWidth = 48;
    const valueLines = doc.splitTextToSize(value || "-", 126) as string[];
    const height = Math.max(6,valueLines.length*4.5);
    if(y+height>255){doc.addPage();y=18;}
    doc.setFont("times","normal");
    doc.text(label,left,y);
    doc.text(valueLines,left+labelWidth,y);
    y += height;
    doc.setDrawColor(228,213,192);
    doc.setLineWidth(0.12);
    doc.line(left,y-2,right,y-2);
  }

  if(y+42>275){doc.addPage();y=18;} else y+=6;
  doc.addImage(qrDataUrl,"PNG",right-32,y,32,32);
  doc.setFontSize(8);
  doc.text("Scan at reception",right,y+36,{align:"right"});
  doc.setFont("courier","bold");
  doc.text(record.record_id || String(record.internal_id),right,y+41,{align:"right"});

  const safe = filename.replace(/[^a-zA-Z0-9._-]/g,"-");
  doc.save(safe);
}
