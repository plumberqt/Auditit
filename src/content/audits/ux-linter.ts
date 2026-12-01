import type { AIResponse, AuditIssue, AuditSeverity, AuditSummary } from "../../shared/types.ts";
import {
  buildCssSelector,
  getPageBoundingBox,
  isAudititElement,
  isElementVisible,
  normalizeColorString,
  sendRuntimeMessage,
} from "../utils/dom.ts";
import { captureViewportSnapshotBase64 } from "../capture/full-page.ts";

export interface DomUxMetrics {
  fontFamilies: string[];
  fontSizesPx: number[];
  textColors: string[];
  borderRadiiPx: number[];
  buttonSignatures: number;
  tinyTextCount: number;
  headingSkips: string[];
  hasHorizontalOverflow: boolean;
  hasMissingViewportMeta: boolean;
  hasLoremIpsum: boolean;
}

export function analyzeDomUsability(doc: Document = document): {
  metrics: DomUxMetrics;
  issues: AuditIssue[];
} {
  const issues: AuditIssue[] = [];
  const fontFamilies = new Set<string>();
  const fontSizes = new Set<number>();
  const textColors = new Set<string>();
  const borderRadii = new Set<number>();
  const buttonStyles = new Set<string>();

  let tinyTextEl: Element | null = null;
  let tinyTextCount = 0;

  const elements = Array.from(doc.querySelectorAll("body *"))
    .filter((el) => !isAudititElement(el) && isElementVisible(el))
    .slice(0, 450);

  for (const el of elements) {
    const cs = window.getComputedStyle(el);
    const hasDirectText = Array.from(el.childNodes).some(
      (n) => n.nodeType === 3 && Boolean(n.textContent?.trim()),
    );

    if (hasDirectText) {
      const primaryFont = cs.fontFamily.split(",")[0]?.replace(/['"]/g, "").trim();
      if (primaryFont) fontFamilies.add(primaryFont);

      const fontSize = Math.round(parseFloat(cs.fontSize) || 0);
      if (fontSize > 0) fontSizes.add(fontSize);
      if (fontSize > 0 && fontSize < 12) {
        tinyTextCount++;
        if (!tinyTextEl) tinyTextEl = el;
      }

      if (cs.color) {
        textColors.add(normalizeColorString(cs.color));
      }
    }

    const radius = Math.round(parseFloat(cs.borderRadius) || 0);
    if (radius > 0 && radius < 200) borderRadii.add(radius);

    if (
      el.tagName === "BUTTON" ||
      el.getAttribute("role") === "button" ||
      (el.tagName === "A" && parseFloat(cs.paddingLeft) >= 10 && cs.backgroundColor !== "rgba(0, 0, 0, 0)")
    ) {
      const sig = `${Math.round(parseFloat(cs.height))}x${Math.round(parseFloat(cs.borderRadius))}_${cs.backgroundColor}`;
      buttonStyles.add(sig);
    }
  }

  if (fontFamilies.size > 3) {
    issues.push({
      id: `ux_fonts_${issues.length + 1}`,
      number: 0,
      category: "usability",
      severity: "moderate",
      ruleId: "ux-font-family-bloat",
      title: `Too many distinct font families (${fontFamilies.size})`,
      description: `Found ${fontFamilies.size} font families: ${Array.from(fontFamilies).slice(0, 6).join(", ")}. Best practice is 1–2 families.`,
      fixHint: "Consolidate typography into a single primary sans/serif stack plus optional monospace.",
      source: "local",
    });
  }

  if (fontSizes.size > 10) {
    issues.push({
      id: `ux_typescale_${issues.length + 1}`,
      number: 0,
      category: "usability",
      severity: "minor",
      ruleId: "ux-type-scale-bloat",
      title: `Fragmented type scale (${fontSizes.size} distinct sizes)`,
      description: `Detected ${fontSizes.size} different font sizes (${Array.from(fontSizes).sort((a, b) => a - b).join(", ")}px).`,
      fixHint: "Standardize font sizes around 5–7 typographic tokens (e.g. 12, 14, 16, 20, 24, 32, 48px).",
      source: "local",
    });
  }

  if (textColors.size > 8) {
    issues.push({
      id: `ux_colors_${issues.length + 1}`,
      number: 0,
      category: "usability",
      severity: "minor",
      ruleId: "ux-text-color-bloat",
      title: `Inconsistent text color palette (${textColors.size} colors)`,
      description: `Detected ${textColors.size} distinct text colors across visible copy.`,
      fixHint: "Limit text colors to semantic tokens (primary, secondary, muted, brand, danger/success).",
      source: "local",
    });
  }

  if (borderRadii.size > 6) {
    issues.push({
      id: `ux_radii_${issues.length + 1}`,
      number: 0,
      category: "usability",
      severity: "minor",
      ruleId: "ux-radius-inconsistency",
      title: `Too many corner radius values (${borderRadii.size})`,
      description: `Found ${borderRadii.size} distinct non-zero border-radius values (${Array.from(borderRadii).sort((a, b) => a - b).join(", ")}px).`,
      fixHint: "Use 2–3 radius tokens (e.g. sm 6px, md 10px, pill 9999px).",
      source: "local",
    });
  }

  if (buttonStyles.size > 5) {
    issues.push({
      id: `ux_buttons_${issues.length + 1}`,
      number: 0,
      category: "usability",
      severity: "moderate",
      ruleId: "ux-button-variants",
      title: `Inconsistent button styling (${buttonStyles.size} distinct variants)`,
      description: "Buttons vary widely in height, background, or border-radius across the page.",
      fixHint: "Standardize primary, secondary, and ghost button component tokens.",
      source: "local",
    });
  }

  if (tinyTextCount > 0 && tinyTextEl) {
    issues.push({
      id: `ux_tinytext_${issues.length + 1}`,
      number: 0,
      category: "usability",
      severity: "moderate",
      ruleId: "ux-tiny-text",
      title: `${tinyTextCount} element(s) use text smaller than 12px`,
      description: "Micro text below 12px reduces scannability and readability on desktop and mobile.",
      selector: buildCssSelector(tinyTextEl),
      rect: getPageBoundingBox(tinyTextEl),
      fixHint: "Raise body/caption copy to at least 12px–14px.",
      source: "local",
    });
  }

  // Heading hierarchy check
  const headings = Array.from(doc.querySelectorAll("h1, h2, h3, h4, h5, h6")).filter(
    (h) => !isAudititElement(h) && isElementVisible(h),
  );
  const headingSkips: string[] = [];
  let prevLevel = 0;
  for (const h of headings) {
    const level = Number(h.tagName.slice(1));
    if (prevLevel > 0 && level > prevLevel + 1) {
      headingSkips.push(`H${prevLevel} -> H${level}`);
      if (headingSkips.length === 1) {
        issues.push({
          id: `ux_heading_skip_${issues.length + 1}`,
          number: 0,
          category: "usability",
          severity: "moderate",
          ruleId: "ux-heading-hierarchy",
          title: `Skipped heading level (H${prevLevel} → H${level})`,
          description: `Visual hierarchy jumps from H${prevLevel} to H${level} on "${h.textContent?.trim().slice(0, 50)}".`,
          selector: buildCssSelector(h),
          rect: getPageBoundingBox(h),
          fixHint: `Use sequential heading tags (H${prevLevel + 1} instead of H${level}) while styling size via CSS classes.`,
          source: "local",
        });
      }
    }
    prevLevel = level;
  }

  const hasHorizontalOverflow =
    doc.documentElement.scrollWidth > window.innerWidth + 2;
  if (hasHorizontalOverflow) {
    issues.push({
      id: `ux_overflow_${issues.length + 1}`,
      number: 0,
      category: "usability",
      severity: "serious",
      ruleId: "ux-horizontal-overflow",
      title: "Unintended horizontal page overflow",
      description: `Document scrollWidth (${doc.documentElement.scrollWidth}px) exceeds viewport (${window.innerWidth}px).`,
      fixHint: "Locate wide fixed-width blocks or unclipped grids and add `max-width: 100%` / `overflow-x: clip`.",
      source: "local",
    });
  }

  const viewportMeta = doc.querySelector('meta[name="viewport"]');
  const hasMissingViewportMeta = !viewportMeta;
  if (hasMissingViewportMeta) {
    issues.push({
      id: `ux_viewport_${issues.length + 1}`,
      number: 0,
      category: "usability",
      severity: "serious",
      ruleId: "ux-missing-viewport",
      title: "Missing responsive viewport meta tag",
      description: 'No `<meta name="viewport" content="width=device-width, initial-scale=1">` found in `<head>`.',
      fixHint: 'Add `<meta name="viewport" content="width=device-width, initial-scale=1">` inside `<head>`.',
      source: "local",
    });
  }

  const bodyText = doc.body?.innerText ?? doc.body?.textContent ?? "";
  const hasLoremIpsum = /\blorem\s+ipsum\b|\bdolor\s+sit\s+amet\b/i.test(bodyText);
  if (hasLoremIpsum) {
    issues.push({
      id: `ux_lorem_${issues.length + 1}`,
      number: 0,
      category: "usability",
      severity: "critical",
      ruleId: "ux-placeholder-lorem",
      title: "Placeholder Lorem Ipsum text detected",
      description: "Live page still contains Lorem Ipsum placeholder text.",
      fixHint: "Replace all placeholder Latin copy with final product copy before shipping.",
      source: "local",
    });
  }

  return {
    metrics: {
      fontFamilies: Array.from(fontFamilies),
      fontSizesPx: Array.from(fontSizes).sort((a, b) => a - b),
      textColors: Array.from(textColors),
      borderRadiiPx: Array.from(borderRadii).sort((a, b) => a - b),
      buttonSignatures: buttonStyles.size,
      tinyTextCount,
      headingSkips,
      hasHorizontalOverflow,
      hasMissingViewportMeta,
      hasLoremIpsum,
    },
    issues,
  };
}

export async function runUsabilityAudit(options: { useAI: boolean }): Promise<AuditSummary> {
  const { metrics, issues } = analyzeDomUsability(document);
  let usedAI: AuditSummary["usedAI"];
  let aiSummary: string | undefined;

  if (options.useAI) {
    try {
      const snap = await captureViewportSnapshotBase64();
      const aiRes = await sendRuntimeMessage<AIResponse>({
        type: "AUDITIT_AI_REQUEST",
        request: {
          task: "usability_audit",
          systemPrompt:
            "You are a principal product designer performing a UI/UX heuristic evaluation. Return strict JSON: { summary: string, issues: [{ title, severity: 'critical'|'serious'|'moderate'|'minor', description, fixHint }] }. Focus on visual hierarchy, CTA clarity, spacing rhythm, cognitive load, and layout polish.",
          userPrompt: `Page: ${location.href}\nMetrics: ${JSON.stringify(metrics)}\nLocal issues already found: ${issues.map((i) => i.title).join("; ")}`,
          images: snap.base64Data
            ? [{ mimeType: "image/png", base64Data: snap.base64Data }]
            : undefined,
          jsonMode: true,
          maxTokens: 1100,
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
              issues?: Array<{
                title?: string;
                severity?: AuditSeverity;
                description?: string;
                fixHint?: string;
              }>;
            }
          | undefined;
        aiSummary = parsed?.summary ?? aiRes.text;
        for (const extra of parsed?.issues ?? []) {
          if (!extra.title || !extra.description) continue;
          issues.push({
            id: `ai_ux_${issues.length + 1}`,
            number: 0,
            category: "usability",
            severity: extra.severity ?? "moderate",
            ruleId: "ai-ux-heuristic",
            title: extra.title,
            description: extra.description,
            fixHint: extra.fixHint ?? extra.description,
            source: "ai",
          });
        }
      }
    } catch {
      // keep local findings
    }
  }

  const bySeverity: Record<AuditSeverity, number> = {
    critical: 0,
    serious: 0,
    moderate: 0,
    minor: 0,
  };
  let penalty = 0;
  issues.forEach((item, idx) => {
    item.number = idx + 1;
    bySeverity[item.severity]++;
    penalty += item.severity === "critical" ? 14 : item.severity === "serious" ? 8 : item.severity === "moderate" ? 4 : 2;
  });

  return {
    id: `ux_${Date.now()}`,
    category: "usability",
    url: location.href,
    title: document.title || location.hostname,
    timestamp: Date.now(),
    score: Math.max(0, 100 - penalty),
    totalIssues: issues.length,
    bySeverity,
    usedAI,
    aiSummary,
    metrics: {
      fontFamilies: metrics.fontFamilies.length,
      fontSizes: metrics.fontSizesPx.length,
      textColors: metrics.textColors.length,
      buttonVariants: metrics.buttonSignatures,
    },
    issues,
  };
}
