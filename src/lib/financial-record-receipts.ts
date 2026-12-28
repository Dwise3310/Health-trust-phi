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
    ["Funding account number", record.account_id || "-"],
    ["Amount", money(record.amount)],
    ["Bank", record.bank_name || "-"],
    ["Account name", record.bank_account_name || "-"],
    ["Bank account number", record.bank_account || "-"],
    ["Wallet transaction ID (internal)", record.transaction_id || "-"],
    ["Created", timestamp(record.created_at)],
    ["Handled", timestamp(record.handled_at)],
    ["Handled by", record.handled_by || "-"],
    ["Details", record.detail || "-"],
    ["Admin note", record.note || "-"],
    ["Internal reference", record.ref_id || String(record.internal_id)],
  ] as Array<[string, string]>;
}

export function printFinancialRecord(record: FinancialRecord, qrDataUrl: string) {
  const title = record.record_type === "withdrawal" ? "Withdrawal receipt" : "Deposit receipt";
  const id = record.record_id || String(record.internal_id);
  const fields = rows(record).map(([label, value]) => `
    <tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value)}</td></tr>
  `).join("");
  const estimatedHeight = Math.max(220, 95 + rows(record).reduce((sum, [label, value]) => sum + 7 + Math.ceil(String(value).length / 34) * 4, 0));
  const html = `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escapeHtml(title)} · ${escapeHtml(id)}</title>
<style>
*{box-sizing:border-box}
@page{size:80mm ${estimatedHeight}mm;margin:3mm}
html,body{margin:0;padding:0;width:80mm;background:#fff;color:#211d17;font:10px/1.4 Arial,Helvetica,sans-serif}
.receipt{width:74mm;margin:0 auto;padding:2mm 0}
.brand{text-align:center;font-size:8px;font-weight:700;letter-spacing:.08em;margin:0 0 3px}
h1{text-align:center;font-size:16px;margin:0 0 3px}
.meta{text-align:center;color:#62584b;font-size:8px;margin:0 0 8px;overflow-wrap:anywhere}
.rule{border:0;border-top:1px dashed #81786c;margin:7px 0}
table{width:100%;border-collapse:collapse;table-layout:fixed}
th,td{padding:4px 0;border-bottom:1px dotted #d5cec3;vertical-align:top;overflow-wrap:anywhere}
th{width:37%;text-align:left;color:#655b4e;font-weight:400;padding-right:4px}
td{text-align:right;font-weight:600;font-variant-numeric:tabular-nums}
.qr{text-align:center;margin:10px auto 4px;break-inside:avoid}
.qr img{display:block;width:28mm;height:28mm;object-fit:contain;margin:0 auto 4px}
.qr strong{font:700 9px monospace;overflow-wrap:anywhere}
.footer{text-align:center;font-size:8px;color:#62584b;margin-top:8px}
@media screen{body{margin:0 auto;padding:8px 0}.receipt{border:1px solid #e5e0d8;padding:5mm 3mm;box-shadow:0 2px 12px #0001}}
</style></head><body>
<main class="receipt">
<p class="brand">SURE HEALTH · EASTERN RYSE SPECIALIST HOSPITAL</p>
<h1>${escapeHtml(title)}</h1>
<p class="meta">FINANCIAL RECORD · ${escapeHtml(timestamp(new Date().toISOString()))}</p>
<hr class="rule"/>
<table><tbody>${fields}</tbody></table>
<div class="qr"><img src="${qrDataUrl}" alt="Scannable record QR"/><strong>${escapeHtml(id)}</strong><p>Scan at reception</p></div>
<hr class="rule"/><p class="footer">Keep this slip for your records.</p>
</main><script>window.addEventListener("load",()=>{window.focus();window.print()})</script>
</body></html>`;
  const popup = window.open("", "_blank", "popup,width=420,height=900");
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
  const contentRows = rows(record);
  const lineRows = contentRows.map(([label, value]) => {
    const lines = String(value || "-").match(/.{1,34}(?:\s|$)|.{1,34}/g) || ["-"];
    return { label, value: String(value || "-"), lines };
  });
  const height = Math.max(220, 52 + lineRows.reduce((sum, row) => sum + Math.max(7, row.lines.length * 4.5 + 2), 0) + 48);
  const doc = new jsPDF({ unit: "mm", format: [80, height], compress: true });
  const left = 5;
  const right = 75;
  let y = 9;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.text("SURE HEALTH · EASTERN RYSE SPECIALIST HOSPITAL", 40, y, { align: "center" });
  y += 7;
  doc.setFontSize(13);
  doc.text(record.record_type === "withdrawal" ? "Withdrawal receipt" : "Deposit receipt", 40, y, { align: "center" });
  y += 5;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.text("FINANCIAL RECORD", 40, y, { align: "center" });
  y += 5;
  doc.setDrawColor(120, 112, 100);
  doc.setLineWidth(0.25);
  doc.line(left, y, right, y);
  y += 5;

  for (const row of lineRows) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(100, 91, 78);
    doc.text(row.label, left, y);
    const valueLines = doc.splitTextToSize(row.value, 43) as string[];
    doc.setFont("helvetica", "bold");
    doc.setTextColor(35, 31, 25);
    doc.text(valueLines, right, y, { align: "right" });
    y += Math.max(7, valueLines.length * 4 + 2);
    doc.setDrawColor(220, 212, 200);
    doc.setLineWidth(0.12);
    doc.line(left, y - 2, right, y - 2);
  }

  y += 3;
  doc.addImage(qrDataUrl, "PNG", 26, y, 28, 28);
  y += 31;
  doc.setFont("courier", "bold");
  doc.setFontSize(7);
  doc.text(record.record_id || String(record.internal_id), 40, y, { align: "center" });
  y += 5;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  doc.text("Scan at reception · Keep this slip for your records.", 40, y, { align: "center", maxWidth: 68 });

  const safe = filename.replace(/[^a-zA-Z0-9._-]/g, "-");
  doc.save(safe);
}
