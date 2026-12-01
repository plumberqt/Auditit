export const AUDITIT_SHADOW_CSS = `
:host {
  all: initial;
  font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  color-scheme: dark;
}

* {
  box-sizing: border-box;
}

.auditit-shell {
  --bg: #0b1120;
  --panel: #111827;
  --panel-alt: #1e293b;
  --border: #263348;
  --text: #f1f5f9;
  --muted: #94a3b8;
  --accent: #38bdf8;
  --accent-strong: #0284c7;
  --success: #34d399;
  --warn: #fbbf24;
  --danger: #f43f5e;
  --orange: #fb923c;
  color: var(--text);
  font-size: 13px;
  line-height: 1.45;
}

.auditit-shell.light {
  --bg: #f8fafc;
  --panel: #ffffff;
  --panel-alt: #f1f5f9;
  --border: #cbd5e1;
  --text: #0f172a;
  --muted: #475569;
  --accent: #0284c7;
  --accent-strong: #0369a1;
  --success: #059669;
  --warn: #d97706;
  --danger: #e11d48;
  --orange: #ea580c;
  color-scheme: light;
}

.auditit-panel {
  position: fixed;
  top: 20px;
  right: 20px;
  width: 430px;
  max-width: calc(100vw - 24px);
  max-height: calc(100vh - 40px);
  display: flex;
  flex-direction: column;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: 0 22px 55px rgba(2, 6, 23, 0.55);
  z-index: 2147483645;
  overflow: hidden;
}

.auditit-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  background: var(--panel);
  border-bottom: 1px solid var(--border);
  cursor: move;
  user-select: none;
}

.auditit-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 700;
  font-size: 14px;
  letter-spacing: -0.01em;
}

.auditit-badge {
  font-size: 10px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 999px;
  background: rgba(52, 211, 153, 0.16);
  color: var(--success);
  border: 1px solid rgba(52, 211, 153, 0.35);
}

.auditit-tabs {
  display: flex;
  gap: 2px;
  padding: 6px 8px;
  background: var(--panel);
  border-bottom: 1px solid var(--border);
  overflow-x: auto;
}

.auditit-tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 6px 9px;
  border-radius: 8px;
  border: none;
  background: transparent;
  color: var(--muted);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}

.auditit-tab:hover {
  color: var(--text);
  background: var(--panel-alt);
}

.auditit-tab.active {
  color: var(--text);
  background: var(--panel-alt);
  box-shadow: inset 0 0 0 1px var(--border);
}

.auditit-body {
  padding: 12px 14px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.auditit-card {
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.auditit-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.auditit-between {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.auditit-grid-2 {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.auditit-grid-3 {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}

.auditit-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 7px 11px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--panel-alt);
  color: var(--text);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: opacity 0.12s ease, transform 0.08s ease;
}

.auditit-btn:hover:not(:disabled) {
  opacity: 0.92;
}

.auditit-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.auditit-btn.primary {
  background: var(--accent-strong);
  border-color: var(--accent);
  color: #ffffff;
}

.auditit-btn.danger {
  background: rgba(244, 63, 94, 0.16);
  border-color: rgba(244, 63, 94, 0.45);
  color: var(--danger);
}

.auditit-btn.icon {
  padding: 5px;
  min-width: 28px;
  height: 28px;
}

.auditit-input,
.auditit-select {
  width: 100%;
  padding: 7px 9px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
  font-size: 12px;
  outline: none;
}

.auditit-input:focus,
.auditit-select:focus {
  border-color: var(--accent);
}

.auditit-label {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 11px;
  font-weight: 600;
  color: var(--muted);
}

.auditit-score-ring {
  font-size: 22px;
  font-weight: 800;
  color: var(--success);
}

.auditit-score-ring.warn {
  color: var(--warn);
}

.auditit-score-ring.bad {
  color: var(--danger);
}

.auditit-sev {
  font-size: 10px;
  font-weight: 700;
  text-transform: uppercase;
  padding: 2px 6px;
  border-radius: 999px;
}

.sev-critical {
  background: rgba(244, 63, 94, 0.18);
  color: #fda4af;
  border: 1px solid rgba(244, 63, 94, 0.4);
}
.sev-serious {
  background: rgba(251, 146, 60, 0.18);
  color: #fdba74;
  border: 1px solid rgba(251, 146, 60, 0.4);
}
.sev-moderate {
  background: rgba(251, 191, 36, 0.18);
  color: #fde68a;
  border: 1px solid rgba(251, 191, 36, 0.4);
}
.sev-minor {
  background: rgba(56, 189, 248, 0.18);
  color: #7dd3fc;
  border: 1px solid rgba(56, 189, 248, 0.4);
}

.auditit-shell.light .sev-critical { color: #be123c; }
.auditit-shell.light .sev-serious { color: #c2410c; }
.auditit-shell.light .sev-moderate { color: #b45309; }
.auditit-shell.light .sev-minor { color: #0369a1; }

.auditit-issue-item {
  border: 1px solid var(--border);
  border-radius: 9px;
  padding: 8px 10px;
  background: var(--panel);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.auditit-issue-item.selected {
  border-color: var(--accent);
  background: var(--panel-alt);
}

.auditit-code {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  background: var(--bg);
  padding: 3px 6px;
  border-radius: 6px;
  border: 1px solid var(--border);
  word-break: break-all;
}

.auditit-diff-pre {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  max-height: 250px;
  overflow: auto;
  padding: 6px;
}

.diff-line-add {
  background: rgba(52, 211, 153, 0.16);
  color: #6ee7b7;
}
.diff-line-rem {
  background: rgba(244, 63, 94, 0.16);
  color: #fda4af;
}

.auditit-pin {
  position: absolute;
  width: 24px;
  height: 24px;
  border-radius: 999px;
  border: 2px solid #ffffff;
  color: #ffffff;
  font-weight: 800;
  font-size: 11px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: 0 3px 10px rgba(0, 0, 0, 0.45);
  z-index: 2147483643;
  transform: translate(-50%, -50%);
}

.auditit-highlight-box {
  position: absolute;
  border: 2px dashed #38bdf8;
  background: rgba(56, 189, 248, 0.12);
  pointer-events: none;
  z-index: 2147483642;
}

.auditit-pill-bar {
  position: fixed;
  bottom: 18px;
  left: 50%;
  transform: translateX(-50%);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 6px 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  box-shadow: 0 12px 32px rgba(2, 6, 23, 0.5);
  z-index: 2147483644;
}

.auditit-status-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  display: inline-block;
}
.dot-ok { background: var(--success); }
.dot-cool { background: var(--warn); }
.dot-off { background: var(--muted); }
`;
