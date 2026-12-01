import axe from "axe-core";
import type { AIResponse, AuditIssue, AuditSeverity, AuditSummary } from "../../shared/types.ts";
import {
  apcaLc,
  buildCssSelector,
  getPageBoundingBox,
  isAudititElement,
  isElementVisible,
  parseRgba,
  resolveEffectiveBackground,
  rgbaToHex,
  sendRuntimeMessage,
  wcagContrastRatio,
} from "../utils/dom.ts";
import { captureViewportSnapshotBase64 } from "../capture/full-page.ts";

function mapAxeImpact(impact?: string | null): AuditSeverity {
  if (impact === "critical") return "critical";
  if (impact === "serious") return "serious";
  if (impact === "moderate") return "moderate";
  return "minor";
}

function scoreFromIssues(issues: AuditIssue[]): number {
  const penalty = issues.reduce((acc, issue) => {
    if (issue.severity === "critical") return acc + 12;
    if (issue.severity === "serious") return acc + 7;
    if (issue.severity === "moderate") return acc + 3;
    return acc + 1;
  }, 0);
  return Math.max(0, Math.min(100, 100 - penalty));
}

function countBySeverity(issues: AuditIssue[]): Record<AuditSeverity, number> {
  const counts: Record<AuditSeverity, number> = {
    critical: 0,
    serious: 0,
    moderate: 0,
    minor: 0,
  };
  for (const item of issues) counts[item.severity]++;
  return counts;
}

function collectExtraA11yChecks(): AuditIssue[] {
  const extras: AuditIssue[] = [];
  const seenSelectors = new Set<string>();

  // 1. APCA & Non-Text Contrast + Missing Alt / Button Label Sanity
  const textCandidates = Array.from(
    document.querySelectorAll("p, a, button, label, h1, h2, h3, h4, span, li"),
  )
    .filter(isElementVisible)
    .slice(0, 140);

  for (const el of textCandidates) {
    const rawText = el.textContent?.trim() ?? "";
    if (!rawText || rawText.length > 180) continue;
    if (el.children.length > 0 && el.tagName !== "A" && el.tagName !== "BUTTON") continue;

    const cs = window.getComputedStyle(el);
    const fg = parseRgba(cs.color);
    if (!fg || fg[3] < 0.2) continue;

    const bg = resolveEffectiveBackground(el);
    const ratio = wcagContrastRatio([fg[0], fg[1], fg[2]], [bg[0], bg[1], bg[2]]);
    const lc = apcaLc([fg[0], fg[1], fg[2]], [bg[0], bg[1], bg[2]]);
    const fontSize = parseFloat(cs.fontSize) || 16;
    const isLarge = fontSize >= 24 || (fontSize >= 18.66 && Number(cs.fontWeight) >= 700);
    const minWcag = isLarge ? 3.0 : 4.5;
    const minApca = isLarge ? 45 : 60;

    if (ratio < minWcag && lc < minApca) {
      const selector = buildCssSelector(el);
      if (seenSelectors.has(`contrast:${selector}`)) continue;
      seenSelectors.add(`contrast:${selector}`);
      extras.push({
        id: `a11y_contrast_${extras.length + 1}`,
        number: 0,
        category: "accessibility",
        severity: ratio < 2.5 ? "critical" : "serious",
        ruleId: "auditit-apca-contrast",
        title: "Low WCAG / APCA text contrast",
        description: `Text "${rawText.slice(0, 48)}" has WCAG ${ratio.toFixed(2)}:1 and APCA Lc ${lc}. Minimum is ${minWcag}:1 (or APCA Lc ${minApca}).`,
        selector,
        elementText: rawText.slice(0, 80),
        rect: getPageBoundingBox(el),
        wcagTags: ["wcag2aa", "wcag143", "apca"],
        expected: `>= ${minWcag}:1 / Lc ${minApca}`,
        actual: `${ratio.toFixed(2)}:1 (FG ${rgbaToHex(fg)} on BG ${rgbaToHex(bg)})`,
        fixHint: `Darken text color or brighten background for ${selector} to achieve >= ${minWcag}:1 contrast.`,
        source: "local",
      });
    }
  }

  // 2. Non-text UI boundary contrast (buttons & form inputs against parent background)
  const controls = Array.from(
    document.querySelectorAll("input:not([type='hidden']), select, textarea, button"),
  )
    .filter(isElementVisible)
    .slice(0, 80);

  for (const ctrl of controls) {
    const cs = window.getComputedStyle(ctrl);
    const parentBg = ctrl.parentElement
      ? resolveEffectiveBackground(ctrl.parentElement)
      : ([255, 255, 255, 1] as [number, number, number, number]);
    const ownBg = parseRgba(cs.backgroundColor);
    const border = parseRgba(cs.borderTopColor);
    const borderWidth = parseFloat(cs.borderTopWidth) || 0;

    const bgRatio =
      ownBg && ownBg[3] > 0.2
        ? wcagContrastRatio([ownBg[0], ownBg[1], ownBg[2]], [parentBg[0], parentBg[1], parentBg[2]])
        : 1;
    const borderRatio =
      border && borderWidth >= 1 && border[3] > 0.2
        ? wcagContrastRatio([border[0], border[1], border[2]], [parentBg[0], parentBg[1], parentBg[2]])
        : 1;

    if (Math.max(bgRatio, borderRatio) < 3.0) {
      const selector = buildCssSelector(ctrl);
      if (seenSelectors.has(`nontext:${selector}`)) continue;
      seenSelectors.add(`nontext:${selector}`);
      extras.push({
        id: `a11y_nontext_${extras.length + 1}`,
        number: 0,
        category: "accessibility",
        severity: "moderate",
        ruleId: "auditit-non-text-contrast",
        title: "Interactive control boundary below 3:1 contrast",
        description: `Input/button boundary has ${Math.max(bgRatio, borderRatio).toFixed(2)}:1 contrast against surrounding surface (WCAG 1.4.11 expects >= 3:1).`,
        selector,
        rect: getPageBoundingBox(ctrl),
        wcagTags: ["wcag21aa", "wcag1411"],
        expected: ">= 3.0:1 boundary or fill contrast",
        actual: `${Math.max(bgRatio, borderRatio).toFixed(2)}:1`,
        fixHint: `Increase border contrast or control background contrast on ${selector} to at least 3:1.`,
        source: "local",
      });
    }

    // 3. Personal data inputs missing autocomplete (WCAG 1.3.5)
    if (ctrl.tagName === "INPUT") {
      const input = ctrl as HTMLInputElement;
      const hintStr = `${input.name} ${input.id} ${input.placeholder} ${input.type}`.toLowerCase();
      const personalPattern = /(email|phone|tel|name|address|postal|zip|city|country)/i;
      if (personalPattern.test(hintStr) && !input.getAttribute("autocomplete")) {
        const selector = buildCssSelector(ctrl);
        extras.push({
          id: `a11y_autocomplete_${extras.length + 1}`,
          number: 0,
          category: "accessibility",
          severity: "minor",
          ruleId: "auditit-input-purpose",
          title: "Personal field missing autocomplete attribute",
          description: `Field (${selector}) collects user identity/contact data without an HTML autocomplete token (WCAG 1.3.5).`,
          selector,
          rect: getPageBoundingBox(ctrl),
          wcagTags: ["wcag21aa", "wcag135"],
          expected: 'autocomplete="email" / "name" / "tel" etc.',
          actual: "missing autocomplete",
          fixHint: `Add a standard autocomplete attribute on ${selector}.`,
          source: "local",
        });
      }
    }
  }

  return extras;
}

function runKeyboardFocusProbe(): AuditIssue[] {
  const issues: AuditIssue[] = [];
  const focusables = Array.from(
    document.querySelectorAll<HTMLElement>(
      "a[href], button:not([disabled]), input:not([disabled]):not([type='hidden']), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])",
    ),
  )
    .filter(isElementVisible)
    .slice(0, 35);

  const prevActive = document.activeElement as HTMLElement | null;
  let missingIndicatorCount = 0;
  let firstMissingEl: HTMLElement | null = null;

  for (const el of focusables) {
    const beforeOutline = window.getComputedStyle(el).outlineStyle;
    const beforeShadow = window.getComputedStyle(el).boxShadow;
    const beforeBorder = window.getComputedStyle(el).borderColor;

    el.focus({ preventScroll: true });
    if (document.activeElement !== el) continue;

    const afterCs = window.getComputedStyle(el);
    const outlineWidth = parseFloat(afterCs.outlineWidth) || 0;
    const changed =
      (afterCs.outlineStyle !== "none" && outlineWidth > 0) ||
      afterCs.outlineStyle !== beforeOutline ||
      afterCs.boxShadow !== beforeShadow ||
      afterCs.borderColor !== beforeBorder;

    if (!changed) {
      missingIndicatorCount++;
      if (!firstMissingEl) firstMissingEl = el;
    }
  }

  try {
    prevActive?.focus({ preventScroll: true });
  } catch {
    // ignore
  }

  if (missingIndicatorCount > 0 && firstMissingEl) {
    issues.push({
      id: "a11y_focus_visible",
      number: 0,
      category: "accessibility",
      severity: "serious",
      ruleId: "auditit-focus-visible-probe",
      title: `${missingIndicatorCount} focusable element(s) lack visible focus ring`,
      description: `Live keyboard focus probing found ${missingIndicatorCount} interactive controls with no detectable outline, shadow, or border change when focused (WCAG 2.4.7).`,
      selector: buildCssSelector(firstMissingEl),
      rect: getPageBoundingBox(firstMissingEl),
      wcagTags: ["wcag2aa", "wcag247"],
      expected: "Clear :focus-visible outline (>= 2px)",
      actual: "No visual style change on focus",
      fixHint: "Add `:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }` and never strip focus rings without an accessible replacement.",
      source: "local",
    });
  }

  // Interactive target size check (WCAG 2.2 SC 2.5.8 >= 24x24px)
  let undersizedCount = 0;
  let firstSmall: HTMLElement | null = null;
  for (const el of focusables) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && (r.width < 24 || r.height < 24)) {
      undersizedCount++;
      if (!firstSmall) firstSmall = el;
    }
  }
  if (undersizedCount > 0 && firstSmall) {
    issues.push({
      id: "a11y_target_size",
      number: 0,
      category: "accessibility",
      severity: "moderate",
      ruleId: "auditit-target-size-24",
      title: `${undersizedCount} interactive target(s) smaller than 24×24px`,
      description: "WCAG 2.2 SC 2.5.8 requires pointer/touch targets to be at least 24×24 CSS pixels (or adequately spaced).",
      selector: buildCssSelector(firstSmall),
      rect: getPageBoundingBox(firstSmall),
      wcagTags: ["wcag22aa", "wcag258"],
      expected: ">= 24×24px",
      actual: `${Math.round(firstSmall.getBoundingClientRect().width)}×${Math.round(firstSmall.getBoundingClientRect().height)}px`,
      fixHint: "Increase clickable padding/min-width/min-height to at least 24×24px.",
      source: "local",
    });
  }

  return issues;
}

export async function runAccessibilityAudit(options: {
  deep: boolean;
  useAI: boolean;
}): Promise<AuditSummary> {
  const rootEl = document.getElementById("auditit-extension-root");
  const prevDisplay = rootEl?.style.display ?? "";
  if (rootEl) rootEl.style.display = "none";

  let axeResults: axe.AxeResults;
  try {
    axeResults = await axe.run(document, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
      },
      elementRef: false,
    });
  } finally {
    if (rootEl) rootEl.style.display = prevDisplay;
  }

  const issues: AuditIssue[] = [];
  for (const violation of axeResults.violations) {
    for (const node of violation.nodes.slice(0, 6)) {
      const targetSelector = Array.isArray(node.target)
        ? String(node.target[0] ?? "")
        : String(node.target ?? "");
      const targetEl = targetSelector ? document.querySelector(targetSelector) : null;
      if (isAudititElement(targetEl)) continue;

      issues.push({
        id: `axe_${violation.id}_${issues.length + 1}`,
        number: 0,
        category: "accessibility",
        severity: mapAxeImpact(node.impact ?? violation.impact),
        ruleId: violation.id,
        title: violation.help,
        description: node.failureSummary || violation.description,
        selector: targetSelector,
        rect: targetEl ? getPageBoundingBox(targetEl) : undefined,
        wcagTags: violation.tags,
        fixHint: `${violation.help}. Reference: ${violation.helpUrl}`,
        source: "axe",
      });
    }
  }

  issues.push(...collectExtraA11yChecks());

  if (options.deep) {
    issues.push(...runKeyboardFocusProbe());
  }

  let usedAI: AuditSummary["usedAI"];
  let aiSummary: string | undefined;

  if (options.useAI) {
    try {
      const snap = await captureViewportSnapshotBase64();
      const compactFindings = issues.slice(0, 20).map((i) => ({
        ruleId: i.ruleId,
        severity: i.severity,
        title: i.title,
        selector: i.selector,
      }));
      const aiRes = await sendRuntimeMessage<AIResponse>({
        type: "AUDITIT_AI_REQUEST",
        request: {
          task: "a11y_judge",
          systemPrompt:
            "You are a senior WCAG 2.2 accessibility auditor. Return strict JSON with keys: `summary` (string) and `extraIssues` (array of {title, severity, description, fixHint}). Only report high-confidence visual/semantic issues visible in the screenshot not already obvious from DOM rules.",
          userPrompt: `URL: ${location.href}\nTitle: ${document.title}\nAutomated findings (${issues.length}): ${JSON.stringify(compactFindings)}`,
          images: snap.base64Data
            ? [{ mimeType: "image/png", base64Data: snap.base64Data }]
            : undefined,
          jsonMode: true,
          maxTokens: 1000,
        },
      });

      if (aiRes?.ok) {
        usedAI = {
          profileLabel: aiRes.usedLabel ?? "AI",
          model: aiRes.usedModel ?? "",
          failoverCount: Math.max(0, aiRes.attempts.length - 1),
        };
        const parsed = aiRes.json as
          | {
              summary?: string;
              extraIssues?: Array<{
                title?: string;
                severity?: AuditSeverity;
                description?: string;
                fixHint?: string;
              }>;
            }
          | undefined;
        aiSummary = parsed?.summary ?? aiRes.text;
        for (const extra of parsed?.extraIssues ?? []) {
          if (!extra.title || !extra.description) continue;
          issues.push({
            id: `ai_a11y_${issues.length + 1}`,
            number: 0,
            category: "accessibility",
            severity: extra.severity ?? "moderate",
            ruleId: "ai-visual-a11y",
            title: extra.title,
            description: extra.description,
            fixHint: extra.fixHint ?? extra.description,
            source: "ai",
          });
        }
      }
    } catch {
      // Fallback cleanly to deterministic results
    }
  }

  issues.forEach((item, idx) => {
    item.number = idx + 1;
  });

  return {
    id: `a11y_${Date.now()}`,
    category: "accessibility",
    url: location.href,
    title: document.title || location.hostname,
    timestamp: Date.now(),
    score: scoreFromIssues(issues),
    totalIssues: issues.length,
    bySeverity: countBySeverity(issues),
    usedAI,
    aiSummary,
    metrics: {
      axeViolations: axeResults.violations.length,
      axePasses: axeResults.passes.length,
      deepChecks: options.deep ? "Enabled" : "Quick",
    },
    issues,
  };
}
