import type { HtmlDiffLine, SeoDiffEntry, WebSeoMeta } from "../../shared/types.ts";

export function formatHtmlForDiff(rawHtml: string): string[] {
  const formatted = rawHtml
    .replace(/>\s+</g, ">\n<")
    .replace(/\s{2,}/g, " ")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return formatted.slice(0, 800);
}

/**
 * Line-level Longest Common Subsequence (LCS) diff with bounded DP table.
 */
export function computeHtmlLineDiff(leftLines: string[], rightLines: string[]): HtmlDiffLine[] {
  const m = leftLines.length;
  const n = rightLines.length;

  // Guard huge pages by keeping diff responsive
  if (m * n > 300_000) {
    const out: HtmlDiffLine[] = [];
    const maxLen = Math.max(m, n);
    for (let i = 0; i < Math.min(maxLen, 300); i++) {
      const l = leftLines[i];
      const r = rightLines[i];
      if (l === r && l !== undefined) {
        out.push({ type: "context", lineNumberLeft: i + 1, lineNumberRight: i + 1, text: l });
      } else {
        if (l !== undefined) out.push({ type: "removed", lineNumberLeft: i + 1, text: l });
        if (r !== undefined) out.push({ type: "added", lineNumberRight: i + 1, text: r });
      }
    }
    return out;
  }

  const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (leftLines[i] === rightLines[j]) {
        dp[i][j] = 1 + dp[i + 1][j + 1];
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const result: HtmlDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (leftLines[i] === rightLines[j]) {
      result.push({
        type: "context",
        lineNumberLeft: i + 1,
        lineNumberRight: j + 1,
        text: leftLines[i],
      });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ type: "removed", lineNumberLeft: i + 1, text: leftLines[i] });
      i++;
    } else {
      result.push({ type: "added", lineNumberRight: j + 1, text: rightLines[j] });
      j++;
    }
  }
  while (i < m) {
    result.push({ type: "removed", lineNumberLeft: i + 1, text: leftLines[i++] });
  }
  while (j < n) {
    result.push({ type: "added", lineNumberRight: j + 1, text: rightLines[j++] });
  }

  return result;
}

export function compareSeoMeta(live: WebSeoMeta, target: WebSeoMeta): SeoDiffEntry[] {
  const fields: Array<[string, string]> = [
    ["Title", "title"],
    ["Meta Description", "description"],
    ["Canonical URL", "canonical"],
    ["Robots", "robots"],
    ["HTML Lang", "lang"],
    ["H1 Count", "h1Count"],
    ["Primary H1", "h1Text"],
    ["OG Title", "ogTitle"],
    ["OG Description", "ogDescription"],
    ["OG Image", "ogImage"],
    ["Twitter Card", "twitterCard"],
  ];

  return fields.map(([label, key]) => {
    const liveValue = String((live as unknown as Record<string, unknown>)[key] ?? "");
    const targetValue = String((target as unknown as Record<string, unknown>)[key] ?? "");
    return {
      field: label,
      liveValue,
      targetValue,
      changed: liveValue !== targetValue,
    };
  });
}

/**
 * 3-gram Jaccard similarity on structural text/markup for quick page-identity check.
 */
export function computePageSimilarityScore(leftText: string, rightText: string): number {
  const makeGrams = (input: string): Set<string> => {
    const clean = input.toLowerCase().replace(/\s+/g, " ").trim().slice(0, 6000);
    const grams = new Set<string>();
    for (let i = 0; i <= clean.length - 3; i++) {
      grams.add(clean.slice(i, i + 3));
    }
    return grams;
  };

  const a = makeGrams(leftText);
  const b = makeGrams(rightText);
  if (a.size === 0 && b.size === 0) return 1;
  if (a.size === 0 || b.size === 0) return 0;

  let intersection = 0;
  for (const gram of a) {
    if (b.has(gram)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return Math.round((intersection / Math.max(1, union)) * 1000) / 1000;
}
