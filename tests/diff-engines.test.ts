import { describe, expect, it } from "vitest";
import { computePixelDiffBoxes } from "../src/content/diff/pixel-diff.ts";
import {
  compareSeoMeta,
  computeHtmlLineDiff,
  computePageSimilarityScore,
} from "../src/content/diff/dom-source-diff.ts";
import {
  compareFigmaNodesToDom,
  flattenFigmaTree,
  isDynamicTextValue,
} from "../src/content/diff/figma-dom-diff.ts";
import { parseFigmaUrl } from "../src/background/figma-client.ts";

describe("Web Diff & Figma Diff Engines", () => {
  it("clusters changed pixels into bounding boxes cleanly", () => {
    const w = 40;
    const h = 40;
    const imgA = new Uint8ClampedArray(w * h * 4).fill(255);
    const imgB = new Uint8ClampedArray(w * h * 4).fill(255);

    // Paint an 8x8 changed rectangle in top-left (x=4..11, y=4..11)
    for (let y = 4; y < 12; y++) {
      for (let x = 4; x < 12; x++) {
        const idx = (y * w + x) * 4;
        imgB[idx] = 20;
        imgB[idx + 1] = 20;
        imgB[idx + 2] = 220;
      }
    }

    const res = computePixelDiffBoxes(
      { width: w, height: h, data: imgA },
      { width: w, height: h, data: imgB },
      { dilationRadius: 1, minRegionArea: 20 },
    );

    expect(res.boxes).toHaveLength(1);
    expect(res.boxes[0].changedPixels).toBe(64);
    expect(res.mismatchRatio).toBeCloseTo(64 / 1600, 4);
  });

  it("computes HTML LCS line diff, SEO diff, and 3-gram Jaccard similarity", () => {
    const diff = computeHtmlLineDiff(
      ["<html>", "<h1>Old Heading</h1>", "</html>"],
      ["<html>", "<h1>New Heading</h1>", "<p>Extra</p>", "</html>"],
    );
    expect(diff.some((l) => l.type === "removed" && l.text.includes("Old Heading"))).toBe(true);
    expect(diff.some((l) => l.type === "added" && l.text.includes("Extra"))).toBe(true);

    const seo = compareSeoMeta(
      {
        title: "Home",
        description: "Desc A",
        canonical: "",
        robots: "index",
        lang: "en",
        h1Count: 1,
        h1Text: "Hello",
        ogTitle: "",
        ogDescription: "",
        ogImage: "",
        twitterCard: "",
      },
      {
        title: "Home Updated",
        description: "Desc A",
        canonical: "",
        robots: "noindex",
        lang: "en",
        h1Count: 1,
        h1Text: "Hello",
        ogTitle: "",
        ogDescription: "",
        ogImage: "",
        twitterCard: "",
      },
    );
    expect(seo.filter((s) => s.changed).map((s) => s.field)).toEqual(["Title", "Robots"]);

    expect(computePageSimilarityScore("Hello world pricing page", "Hello world pricing page")).toBe(1);
    expect(computePageSimilarityScore("Completely different text", "1234567890 zzz")).toBeLessThan(0.2);
  });

  it("parses Figma URLs and detects Figma vs DOM typography & color mismatches", () => {
    expect(
      parseFigmaUrl("https://www.figma.com/design/AbCdEf1234567890/App?node-id=12-345"),
    ).toEqual({
      fileKey: "AbCdEf1234567890",
      nodeId: "12:345",
    });

    const figmaDoc = {
      id: "0:1",
      name: "Landing",
      type: "FRAME",
      absoluteBoundingBox: { x: 100, y: 200, width: 1440, height: 900 },
      children: [
        {
          id: "1:2",
          name: "Hero Title",
          type: "TEXT",
          characters: "Ship Faster",
          absoluteBoundingBox: { x: 180, y: 260, width: 300, height: 48 },
          fills: [{ type: "SOLID", color: { r: 1, g: 0, b: 0 } }],
          style: { fontFamily: "Inter", fontSize: 32, fontWeight: 700 },
        },
      ],
    };

    const { rootBox, nodes } = flattenFigmaTree(figmaDoc);
    const issues = compareFigmaNodesToDom(
      nodes,
      rootBox,
      [
        {
          selector: "h1",
          tag: "h1",
          text: "Ship Faster",
          box: { x: 80, y: 60, width: 300, height: 48 },
          colorHex: "#111111",
          bgHex: "#FFFFFF",
          fontFamily: "Inter",
          fontSize: 24,
          fontWeight: 700,
          lineHeightPx: 30,
          cornerRadius: 0,
        },
      ],
      1440,
    );

    expect(issues.some((i) => i.property === "font-size")).toBe(true);
    expect(issues.some((i) => i.property === "color")).toBe(true);
    expect(isDynamicTextValue("12:45")).toBe(true);
    expect(isDynamicTextValue("Start free trial")).toBe(false);
  });
});
