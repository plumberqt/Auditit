import { beforeEach, describe, expect, it } from "vitest";
import { analyzeDomUsability } from "../src/content/audits/ux-linter.ts";
import { analyzePageCopy, computeFleschReadingEase } from "../src/content/audits/copy-linter.ts";

describe("UX & Copy Deterministic Linters", () => {
  beforeEach(() => {
    Element.prototype.getBoundingClientRect = () =>
      ({
        x: 10,
        y: 10,
        width: 160,
        height: 32,
        top: 10,
        left: 10,
        right: 170,
        bottom: 42,
        toJSON: () => ({}),
      }) as DOMRect;
  });

  it("computes Flesch Reading Ease and catches vague CTAs + inconsistent auth copy", () => {
    const simple = computeFleschReadingEase("Click the button to save your file today.");
    const dense = computeFleschReadingEase(
      "Notwithstanding architectural stipulations regarding asymmetrical distributed synchronization mechanisms, implementation necessitates orchestration.",
    );
    expect(simple.score).toBeGreaterThan(dense.score);

    document.body.innerHTML = `
      <main>
        <h1>Welcome to Acme</h1>
        <p>Sign in to manage projects or Log in anytime!</p>
        <button>Click here</button>
        <a href="/more">Learn more</a>
      </main>
    `;

    const copy = analyzePageCopy(document);
    const rules = copy.issues.map((i) => i.ruleId);
    expect(rules).toContain("copy-vague-cta");
    expect(rules).toContain("copy-inconsistent-auth-term");
  });

  it("flags heading skips, missing viewport meta, and lorem ipsum in UX audit", () => {
    document.head.innerHTML = `<title>Test</title>`;
    document.body.innerHTML = `
      <main>
        <h1>Heading One</h1>
        <h4>Skipped Two Levels</h4>
        <p>Lorem ipsum dolor sit amet.</p>
      </main>
    `;

    const { metrics, issues } = analyzeDomUsability(document);
    const ruleIds = issues.map((i) => i.ruleId);
    expect(metrics.hasMissingViewportMeta).toBe(true);
    expect(metrics.hasLoremIpsum).toBe(true);
    expect(ruleIds).toContain("ux-missing-viewport");
    expect(ruleIds).toContain("ux-placeholder-lorem");
    expect(ruleIds).toContain("ux-heading-hierarchy");
  });
});
