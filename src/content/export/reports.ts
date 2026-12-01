import * as XLSX from "xlsx";
import type { AuditSummary, FigmaCompareItem, WebDiffResult } from "../../shared/types.ts";
import { sendRuntimeMessage } from "../utils/dom.ts";

function stringToBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function triggerDownload(filename: string, mime: string, base64Data: string): Promise<void> {
  const dataUrl = `data:${mime};base64,${base64Data}`;
  try {
    const res = await sendRuntimeMessage<{ ok: boolean }>({
      type: "AUDITIT_DOWNLOAD_FILE",
      filename,
      dataUrl,
    });
    if (res?.ok) return;
  } catch {
    // Fallback to direct anchor download if runtime unavailable
  }
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = filename;
  a.click();
}

export function buildFixPrompt(summary: AuditSummary): string {
  const lines = [
    `Fix the following ${summary.category.toUpperCase()} audit issues on \`${summary.url}\` (Score: ${summary.score}/100):`,
    "",
  ];
  for (const issue of summary.issues) {
    lines.push(`### #${issue.number} [${issue.severity.toUpperCase()}] ${issue.title}`);
    if (issue.selector) lines.push(`- **Selector:** \`${issue.selector}\``);
    if (issue.expected || issue.actual) {
      lines.push(`- **Expected vs Actual:** Expected \`${issue.expected ?? "-"}\`, Got \`${issue.actual ?? "-"}\``);
    }
    lines.push(`- **Problem:** ${issue.description}`);
    lines.push(`- **Fix:** ${issue.fixHint}`);
    lines.push("");
  }
  return lines.join("\n");
}

export function buildWebDiffRevertPrompt(diff: WebDiffResult): string {
  const lines = [
    `Align \`${diff.liveUrl}\` back to match reference \`${diff.targetUrl}\` (${diff.overallMismatchPercent}% pixel mismatch):`,
    "",
    "### Visual Regressions",
  ];
  for (const box of diff.boxes) {
    lines.push(
      `- **Region #${box.number}** (${box.width}×${box.height}px at x=${box.x}, y=${box.y}, ${box.changedPixels} changed px): ${box.aiExplanation ?? "Visual mismatch detected."}`,
    );
  }
  const changedSeo = diff.seoDiff.filter((s) => s.changed);
  if (changedSeo.length > 0) {
    lines.push("", "### SEO / Head Differences");
    for (const s of changedSeo) {
      lines.push(`- **${s.field}:** Live=\`${s.liveValue || "(empty)"}\` vs Target=\`${s.targetValue || "(empty)"}\``);
    }
  }
  return lines.join("\n");
}

export function buildFigmaFixPrompt(items: FigmaCompareItem[], figmaUrl: string): string {
  const lines = [
    `Fix UI implementation discrepancies against Figma design (${figmaUrl}):`,
    "",
  ];
  for (const item of items) {
    lines.push(
      `### #${item.number} [${item.kind.toUpperCase()} / ${item.severity}] ${item.figmaNodeName}`,
    );
    if (item.domSelector) lines.push(`- **Selector:** \`${item.domSelector}\``);
    lines.push(`- **Property:** \`${item.property}\``);
    lines.push(`- **Figma Spec:** \`${item.expected}\` | **Live DOM:** \`${item.actual}\``);
    lines.push(`- **Fix:** ${item.fixHint}`);
    lines.push("");
  }
  return lines.join("\n");
}

export async function exportAuditToXlsx(summary: AuditSummary): Promise<void> {
  const wb = XLSX.utils.book_new();
  const metaRows = [
    { Field: "Tool", Value: "Auditit" },
    { Field: "Category", Value: summary.category },
    { Field: "URL", Value: summary.url },
    { Field: "Page Title", Value: summary.title },
    { Field: "Score", Value: summary.score },
    { Field: "Total Issues", Value: summary.totalIssues },
    { Field: "Timestamp", Value: new Date(summary.timestamp).toISOString() },
  ];
  const issueRows = summary.issues.map((i) => ({
    "#": i.number,
    Severity: i.severity,
    Rule: i.ruleId,
    Title: i.title,
    Selector: i.selector ?? "",
    Expected: i.expected ?? "",
    Actual: i.actual ?? "",
    Description: i.description,
    FixHint: i.fixHint,
    Source: i.source,
  }));

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(metaRows), "Summary");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(issueRows), "Issues");

  const base64 = XLSX.write(wb, { type: "base64", bookType: "xlsx" }) as string;
  const slug = summary.category.replace(/[^a-z0-9]/gi, "-");
  await triggerDownload(
    `auditit-${slug}-${Date.now()}.xlsx`,
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    base64,
  );
}

export async function exportAuditToJson(summary: AuditSummary): Promise<void> {
  const json = JSON.stringify(summary, null, 2);
  await triggerDownload(
    `auditit-${summary.category}-${Date.now()}.json`,
    "application/json",
    stringToBase64Utf8(json),
  );
}

export async function exportAuditToMarkdown(summary: AuditSummary): Promise<void> {
  const md = buildFixPrompt(summary);
  await triggerDownload(
    `auditit-${summary.category}-${Date.now()}.md`,
    "text/markdown",
    stringToBase64Utf8(md),
  );
}

export function openPrintableHtmlReport(summary: AuditSummary): void {
  const esc = (s: string) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  const rows = summary.issues
    .map(
      (i) => `
      <tr>
        <td>#${i.number}</td>
        <td><span class="sev sev-${esc(i.severity)}">${esc(i.severity)}</span></td>
        <td><strong>${esc(i.title)}</strong><br><small>${esc(i.ruleId)}</small></td>
        <td><code>${esc(i.selector ?? "-")}</code></td>
        <td>${esc(i.description)}<br><strong>Fix:</strong> ${esc(i.fixHint)}</td>
      </tr>`,
    )
    .join("");

  const html = `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>Auditit Report — ${esc(summary.title)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 32px; line-height: 1.45; }
  h1 { margin: 0 0 6px; font-size: 24px; }
  .meta { color: #475569; margin-bottom: 20px; font-size: 13px; }
  .cards { display: flex; gap: 12px; margin-bottom: 20px; }
  .card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 14px; min-width: 110px; }
  .card strong { display: block; font-size: 20px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { border: 1px solid #e2e8f0; padding: 8px 10px; text-align: left; vertical-align: top; }
  th { background: #f8fafc; }
  code { background: #f1f5f9; padding: 2px 4px; border-radius: 4px; font-size: 12px; word-break: break-all; }
  .sev { display: inline-block; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 700; text-transform: uppercase; }
  .sev-critical { background: #fee2e2; color: #991b1b; }
  .sev-serious { background: #ffedd5; color: #9a3412; }
  .sev-moderate { background: #fef3c7; color: #92400e; }
  .sev-minor { background: #e0f2fe; color: #075985; }
  @media print { button { display: none; } }
</style>
</head>
<body>
  <button onclick="window.print()" style="float:right;padding:8px 14px;cursor:pointer;">Print / Save PDF</button>
  <h1>Auditit ${esc(summary.category.toUpperCase())} Report</h1>
  <div class="meta">${esc(summary.url)} • Generated ${new Date(summary.timestamp).toLocaleString()}</div>
  <div class="cards">
    <div class="card"><span>Score</span><strong>${summary.score}/100</strong></div>
    <div class="card"><span>Total Issues</span><strong>${summary.totalIssues}</strong></div>
    <div class="card"><span>Critical</span><strong>${summary.bySeverity.critical}</strong></div>
    <div class="card"><span>Serious</span><strong>${summary.bySeverity.serious}</strong></div>
  </div>
  ${summary.aiSummary ? `<p><strong>AI Summary:</strong> ${esc(summary.aiSummary)}</p>` : ""}
  <table>
    <thead><tr><th>#</th><th>Severity</th><th>Issue</th><th>Selector</th><th>Details & Fix</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
</body>
</html>`;

  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const blobUrl = URL.createObjectURL(blob);
  window.open(blobUrl, "_blank", "noopener");
}
