import type { AIResponse, AuditIssue, AuditSeverity, AuditSummary } from "../../shared/types.ts";
import { buildCssSelector, getPageBoundingBox, isAudititElement, isElementVisible, sendRuntimeMessage } from "../utils/dom.ts";

export function countSyllables(word: string): number {
  const clean = word.toLowerCase().replace(/[^a-z]/g, "");
  if (!clean) return 0;
  if (clean.length <= 3) return 1;
  const trimmed = clean.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "");
  const matches = trimmed.match(/[aeiouy]{1,2}/g);
  return Math.max(1, matches ? matches.length : 1);
}

export function computeFleschReadingEase(text: string): {
  score: number;
  gradeLevel: number;
  words: number;
  sentences: number;
} {
  const sentences = Math.max(1, text.split(/[.!?]+/).filter((s) => s.trim().length > 2).length);
  const wordsArr = text.match(/[a-zA-Z0-9']+/g) ?? [];
  const words = Math.max(1, wordsArr.length);
  const syllables = wordsArr.reduce((sum, w) => sum + countSyllables(w), 0);

  const ease = 206.835 - 1.015 * (words / sentences) - 84.6 * (syllables / words);
  const grade = 0.39 * (words / sentences) + 11.8 * (syllables / words) - 15.59;
  return {
    score: Math.round(Math.max(0, Math.min(100, ease)) * 10) / 10,
    gradeLevel: Math.round(Math.max(1, grade) * 10) / 10,
    words,
    sentences,
  };
}

const VAGUE_CTA_SET = new Set([
  "click here",
  "learn more",
  "read more",
  "submit",
  "go",
  "ok",
  "here",
  "more",
  "details",
]);

export function analyzePageCopy(doc: Document = document): {
  readability: ReturnType<typeof computeFleschReadingEase>;
  issues: AuditIssue[];
} {
  const issues: AuditIssue[] = [];

  const textBlocks = Array.from(
    doc.querySelectorAll("p, li, h1, h2, h3, h4, button, a, label, [role='alert']"),
  ).filter((el) => !isAudititElement(el) && (typeof window === "undefined" || isElementVisible(el)));

  const fullCopy = textBlocks
    .map((el) => el.textContent?.trim() ?? "")
    .filter((t) => t.length > 0)
    .join(". ");

  const readability = computeFleschReadingEase(fullCopy || "Sample text");

  if (readability.words > 35 && readability.score < 45) {
    issues.push({
      id: `copy_readability_${issues.length + 1}`,
      number: 0,
      category: "copy",
      severity: "moderate",
      ruleId: "copy-low-readability",
      title: `Dense copy (Flesch score ${readability.score}, grade ${readability.gradeLevel})`,
      description: "Page copy reads at an academic/dense level. Web UX copy works best around Flesch >= 60 (grade 6–9).",
      fixHint: "Break up long clauses into short, active-voice sentences with simpler words.",
      source: "local",
    });
  }

  // Long sentences (> 30 words)
  for (const el of textBlocks.filter((n) => n.tagName === "P" || n.tagName === "LI")) {
    const text = el.textContent?.trim() ?? "";
    const sentences = text.split(/[.!?]+/).filter((s) => s.trim().length > 0);
    for (const s of sentences) {
      const wc = (s.match(/[a-zA-Z0-9']+/g) ?? []).length;
      if (wc > 32) {
        issues.push({
          id: `copy_long_${issues.length + 1}`,
          number: 0,
          category: "copy",
          severity: "minor",
          ruleId: "copy-long-sentence",
          title: `Long sentence (${wc} words)`,
          description: `"${s.trim().slice(0, 95)}..." is difficult to scan quickly.`,
          selector: buildCssSelector(el),
          rect: typeof el.getBoundingClientRect === "function" ? getPageBoundingBox(el) : undefined,
          fixHint: "Split into two concise sentences under ~20 words each.",
          source: "local",
        });
        break;
      }
    }
  }

  // Vague CTAs
  const ctas = Array.from(doc.querySelectorAll("button, a")).filter(
    (el) => !isAudititElement(el) && (typeof window === "undefined" || isElementVisible(el)),
  );
  for (const cta of ctas) {
    const label = (cta.textContent ?? "").trim().toLowerCase().replace(/\s+/g, " ");
    if (VAGUE_CTA_SET.has(label)) {
      issues.push({
        id: `copy_cta_${issues.length + 1}`,
        number: 0,
        category: "copy",
        severity: "moderate",
        ruleId: "copy-vague-cta",
        title: `Generic CTA label "${cta.textContent?.trim()}"`,
        description: "Generic action labels fail to communicate outcome, value, or destination (especially for screen-reader link lists).",
        selector: buildCssSelector(cta),
        elementText: cta.textContent?.trim(),
        rect: typeof cta.getBoundingClientRect === "function" ? getPageBoundingBox(cta) : undefined,
        fixHint: `Use action + outcome text instead of "${cta.textContent?.trim()}" (e.g., "Download PDF report", "Start free trial").`,
        source: "local",
      });
    }
  }

  // Exclamation spam & inconsistent login/sign-in terminology
  const signInVariants = new Set<string>();
  const normalizedWords = fullCopy.toLowerCase();
  if (/\bsign[\s-]?in\b/.test(normalizedWords)) signInVariants.add("sign in");
  if (/\blog[\s-]?in\b/.test(normalizedWords)) signInVariants.add("log in");
  if (signInVariants.size > 1) {
    issues.push({
      id: `copy_term_${issues.length + 1}`,
      number: 0,
      category: "copy",
      severity: "minor",
      ruleId: "copy-inconsistent-auth-term",
      title: 'Mixed "Sign in" and "Log in" terminology',
      description: 'Both "Sign in" and "Log in" appear on the same page.',
      fixHint: 'Pick one canonical term (either "Sign in" or "Log in") across nav, buttons, and helper text.',
      source: "local",
    });
  }

  const exclamationMatches = fullCopy.match(/!+/g) ?? [];
  if (exclamationMatches.length >= 6 || /!!+/.test(fullCopy)) {
    issues.push({
      id: `copy_exclaim_${issues.length + 1}`,
      number: 0,
      category: "copy",
      severity: "minor",
      ruleId: "copy-exclamation-overuse",
      title: `Excessive exclamation punctuation (${exclamationMatches.length}x)`,
      description: "Heavy exclamation marks reduce perceived product authority and trustworthiness.",
      fixHint: "Reserve exclamation points for genuine celebratory empty/success states.",
      source: "local",
    });
  }

  return { readability, issues: issues.slice(0, 40) };
}

export async function runCopyAudit(options: { useAI: boolean }): Promise<AuditSummary> {
  const { readability, issues } = analyzePageCopy(document);
  let usedAI: AuditSummary["usedAI"];
  let aiSummary: string | undefined;

  if (options.useAI) {
    try {
      const sampleText = Array.from(
        document.querySelectorAll("h1, h2, h3, p, button, a, label"),
      )
        .filter((el) => !isAudititElement(el) && isElementVisible(el))
        .map((el) => `[${el.tagName}] ${el.textContent?.trim() ?? ""}`)
        .filter((line) => line.length > 5)
        .slice(0, 60)
        .join("\n");

      const aiRes = await sendRuntimeMessage<AIResponse>({
        type: "AUDITIT_AI_REQUEST",
        request: {
          task: "copy_audit",
          systemPrompt:
            "You are a principal UX writer and conversion copywriter. Return strict JSON: { summary: string, issues: [{ title, severity: 'critical'|'serious'|'moderate'|'minor', description, fixHint }] }. Identify unclear value propositions, confusing microcopy, passive CTAs, jargon, and tone mismatches.",
          userPrompt: `URL: ${location.href}\nFlesch Reading Ease: ${readability.score} (Grade ${readability.gradeLevel})\nVisible Copy Snippets:\n${sampleText.slice(0, 6000)}`,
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
            id: `ai_copy_${issues.length + 1}`,
            number: 0,
            category: "copy",
            severity: extra.severity ?? "moderate",
            ruleId: "ai-ux-copy",
            title: extra.title,
            description: extra.description,
            fixHint: extra.fixHint ?? extra.description,
            source: "ai",
          });
        }
      }
    } catch {
      // keep local copy audit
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
    penalty += item.severity === "critical" ? 12 : item.severity === "serious" ? 7 : item.severity === "moderate" ? 4 : 2;
  });

  return {
    id: `copy_${Date.now()}`,
    category: "copy",
    url: location.href,
    title: document.title || location.hostname,
    timestamp: Date.now(),
    score: Math.max(0, 100 - penalty),
    totalIssues: issues.length,
    bySeverity,
    usedAI,
    aiSummary,
    metrics: {
      fleschEase: readability.score,
      gradeLevel: readability.gradeLevel,
      wordsAnalyzed: readability.words,
    },
    issues,
  };
}
