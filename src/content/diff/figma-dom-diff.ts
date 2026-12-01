import type {
  AuditSeverity,
  BoundingBox,
  DomElementInspect,
  FigmaCompareItem,
  FigmaStyleNode,
} from "../../shared/types.ts";
import { buildCssSelector, isAudititElement, isElementVisible, normalizeColorString } from "../utils/dom.ts";

interface RawFigmaPaint {
  type?: string;
  visible?: boolean;
  color?: { r: number; g: number; b: number; a?: number };
  opacity?: number;
}

interface RawFigmaDocNode {
  id: string;
  name: string;
  type: string;
  visible?: boolean;
  characters?: string;
  opacity?: number;
  cornerRadius?: number;
  strokeWeight?: number;
  absoluteBoundingBox?: { x: number; y: number; width: number; height: number };
  fills?: RawFigmaPaint[];
  strokes?: RawFigmaPaint[];
  style?: {
    fontFamily?: string;
    fontSize?: number;
    fontWeight?: number;
    lineHeightPx?: number;
    letterSpacing?: number;
  };
  children?: RawFigmaDocNode[];
}

function figmaPaintToHex(paints?: RawFigmaPaint[]): string[] {
  if (!Array.isArray(paints)) return [];
  const out: string[] = [];
  for (const p of paints) {
    if (p.visible === false || p.type !== "SOLID" || !p.color) continue;
    const toHex = (v: number) =>
      Math.max(0, Math.min(255, Math.round(v * 255)))
        .toString(16)
        .padStart(2, "0");
    out.push(`#${toHex(p.color.r)}${toHex(p.color.g)}${toHex(p.color.b)}`.toUpperCase());
  }
  return out;
}

export function flattenFigmaTree(rootDoc: unknown): {
  rootBox: BoundingBox;
  nodes: FigmaStyleNode[];
} {
  const root = rootDoc as RawFigmaDocNode;
  const rootBox: BoundingBox = {
    x: root.absoluteBoundingBox?.x ?? 0,
    y: root.absoluteBoundingBox?.y ?? 0,
    width: root.absoluteBoundingBox?.width ?? 1440,
    height: root.absoluteBoundingBox?.height ?? 900,
  };

  const nodes: FigmaStyleNode[] = [];
  const walk = (node: RawFigmaDocNode) => {
    if (node.visible === false) return;
    if (node.absoluteBoundingBox && node.absoluteBoundingBox.width > 1 && node.absoluteBoundingBox.height > 1) {
      nodes.push({
        id: node.id,
        name: node.name,
        type: node.type,
        text: node.characters?.trim(),
        box: {
          x: node.absoluteBoundingBox.x - rootBox.x,
          y: node.absoluteBoundingBox.y - rootBox.y,
          width: node.absoluteBoundingBox.width,
          height: node.absoluteBoundingBox.height,
        },
        fills: figmaPaintToHex(node.fills),
        strokes: figmaPaintToHex(node.strokes),
        strokeWeight: node.strokeWeight,
        cornerRadius: node.cornerRadius,
        opacity: node.opacity ?? 1,
        fontFamily: node.style?.fontFamily,
        fontSize: node.style?.fontSize,
        fontWeight: node.style?.fontWeight,
        lineHeightPx: node.style?.lineHeightPx,
        letterSpacing: node.style?.letterSpacing,
      });
    }
    for (const child of node.children ?? []) {
      walk(child);
    }
  };

  walk(root);
  return { rootBox, nodes: nodes.slice(0, 350) };
}

export interface LiveDomSpecNode {
  selector: string;
  tag: string;
  text: string;
  box: BoundingBox;
  colorHex: string;
  bgHex: string;
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  lineHeightPx: number;
  cornerRadius: number;
}

export function collectLiveDomSpecNodes(doc: Document = document): LiveDomSpecNode[] {
  const elements = Array.from(doc.querySelectorAll("body *"))
    .filter((el) => !isAudititElement(el) && isElementVisible(el))
    .slice(0, 450);

  return elements.map((el) => {
    const r = el.getBoundingClientRect();
    const cs = window.getComputedStyle(el);
    const primaryFont = cs.fontFamily.split(",")[0]?.replace(/['"]/g, "").trim() ?? "";
    const directText = Array.from(el.childNodes)
      .filter((n) => n.nodeType === 3)
      .map((n) => n.textContent?.trim() ?? "")
      .join(" ")
      .trim();

    return {
      selector: buildCssSelector(el),
      tag: el.tagName.toLowerCase(),
      text: directText || el.textContent?.trim().slice(0, 120) || "",
      box: {
        x: Math.round(r.left + window.scrollX),
        y: Math.round(r.top + window.scrollY),
        width: Math.round(r.width),
        height: Math.round(r.height),
      },
      colorHex: normalizeColorString(cs.color),
      bgHex: normalizeColorString(cs.backgroundColor),
      fontFamily: primaryFont,
      fontSize: Math.round((parseFloat(cs.fontSize) || 16) * 10) / 10,
      fontWeight: Number(cs.fontWeight) || 400,
      lineHeightPx: Math.round((parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.2 || 19) * 10) / 10,
      cornerRadius: Math.round(parseFloat(cs.borderRadius) || 0),
    };
  });
}

export function isDynamicTextValue(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  if (/^\d[\d,.:/%-]*$/.test(t)) return true;
  if (/\b\d{1,2}:\d{2}\b|\b\d+\s*(ago|mins?|hrs?|days?)\b/i.test(t)) return true;
  return false;
}

/**
 * Computes optimal frame-to-DOM horizontal/vertical scale & offset from matching text anchors,
 * then produces structured color/typography/radius/size/content mismatches.
 */
export function compareFigmaNodesToDom(
  figmaNodes: FigmaStyleNode[],
  rootBox: BoundingBox,
  domNodes: LiveDomSpecNode[],
  pageViewportWidth: number,
): FigmaCompareItem[] {
  const issues: FigmaCompareItem[] = [];

  const norm = (s?: string) => (s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
  const domByExactText = new Map<string, LiveDomSpecNode[]>();
  for (const d of domNodes) {
    const key = norm(d.text);
    if (!key || key.length < 2) continue;
    const list = domByExactText.get(key) ?? [];
    list.push(d);
    domByExactText.set(key, list);
  }

  // Calibrate offset & scale from matching text anchors
  const dxList: number[] = [];
  const dyList: number[] = [];
  for (const fn of figmaNodes) {
    if (fn.type !== "TEXT") continue;
    const key = norm(fn.text);
    const matches = domByExactText.get(key);
    if (matches && matches.length === 1) {
      dxList.push(matches[0].box.x - fn.box.x);
      dyList.push(matches[0].box.y - fn.box.y);
    }
  }

  const median = (arr: number[]): number => {
    if (arr.length === 0) return 0;
    const sorted = arr.slice().sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };

  const scaleX = pageViewportWidth > 0 && rootBox.width > 0 ? pageViewportWidth / rootBox.width : 1;
  const offsetX = median(dxList);
  const offsetY = median(dyList);

  const usedDomIndices = new Set<number>();

  const findBestDomMatch = (fn: FigmaStyleNode): LiveDomSpecNode | null => {
    const fKey = norm(fn.text);
    if (fn.type === "TEXT" && fKey) {
      const exactIdx = domNodes.findIndex(
        (d, idx) => !usedDomIndices.has(idx) && norm(d.text) === fKey,
      );
      if (exactIdx >= 0) {
        usedDomIndices.add(exactIdx);
        return domNodes[exactIdx];
      }
    }

    const expectedX = fn.box.x * scaleX + (dxList.length ? offsetX * 0.25 : 0);
    const expectedY = fn.box.y * scaleX + (dyList.length ? offsetY * 0.25 : 0);
    const expectedW = fn.box.width * scaleX;
    const expectedH = fn.box.height * scaleX;

    let bestIdx = -1;
    let bestScore = Infinity;

    for (let i = 0; i < domNodes.length; i++) {
      if (usedDomIndices.has(i)) continue;
      const d = domNodes[i];
      const posDist = Math.hypot(d.box.x - expectedX, d.box.y - expectedY);
      const sizeDist = Math.abs(d.box.width - expectedW) + Math.abs(d.box.height - expectedH);
      const score = posDist + sizeDist * 0.7;
      if (posDist < 90 && score < bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      usedDomIndices.add(bestIdx);
      return domNodes[bestIdx];
    }
    return null;
  };

  const pushIssue = (
    kind: FigmaCompareItem["kind"],
    severity: AuditSeverity,
    figmaNodeName: string,
    domSelector: string | undefined,
    property: string,
    expected: string,
    actual: string,
    rect: BoundingBox,
    fixHint: string,
  ) => {
    issues.push({
      id: `figma_${issues.length + 1}`,
      number: issues.length + 1,
      kind,
      severity,
      figmaNodeName,
      domSelector,
      property,
      expected,
      actual,
      rect,
      fixHint,
    });
  };

  for (const fn of figmaNodes.slice(1, 180)) {
    const dom = findBestDomMatch(fn);
    if (!dom) continue;

    if (fn.type === "TEXT") {
      if (fn.fontSize && Math.abs(fn.fontSize - dom.fontSize) >= 2) {
        pushIssue(
          "typography",
          "moderate",
          fn.name,
          dom.selector,
          "font-size",
          `${fn.fontSize}px`,
          `${dom.fontSize}px`,
          dom.box,
          `Update \`font-size\` on ${dom.selector} to ${fn.fontSize}px.`,
        );
      }
      if (
        fn.fontFamily &&
        dom.fontFamily &&
        !dom.fontFamily.toLowerCase().includes(fn.fontFamily.toLowerCase().split(" ")[0])
      ) {
        pushIssue(
          "typography",
          "minor",
          fn.name,
          dom.selector,
          "font-family",
          fn.fontFamily,
          dom.fontFamily,
          dom.box,
          `Apply font-family "${fn.fontFamily}" on ${dom.selector}.`,
        );
      }
      if (fn.fills[0] && fn.fills[0] !== dom.colorHex) {
        pushIssue(
          "color",
          "moderate",
          fn.name,
          dom.selector,
          "color",
          fn.fills[0],
          dom.colorHex,
          dom.box,
          `Update text color on ${dom.selector} from ${dom.colorHex} to ${fn.fills[0]}.`,
        );
      }
      if (
        fn.text &&
        dom.text &&
        !isDynamicTextValue(fn.text) &&
        !isDynamicTextValue(dom.text) &&
        norm(fn.text) !== norm(dom.text) &&
        fn.text.length < 80
      ) {
        pushIssue(
          "content",
          "minor",
          fn.name,
          dom.selector,
          "textContent",
          fn.text.slice(0, 60),
          dom.text.slice(0, 60),
          dom.box,
          `Align copy on ${dom.selector} with Figma copy "${fn.text.slice(0, 60)}".`,
        );
      }
    } else {
      if (
        fn.cornerRadius !== undefined &&
        Math.abs(fn.cornerRadius - dom.cornerRadius) >= 3 &&
        fn.cornerRadius < 200
      ) {
        pushIssue(
          "radius",
          "minor",
          fn.name,
          dom.selector,
          "border-radius",
          `${fn.cornerRadius}px`,
          `${dom.cornerRadius}px`,
          dom.box,
          `Set \`border-radius: ${fn.cornerRadius}px\` on ${dom.selector}.`,
        );
      }
      if (fn.fills[0] && dom.bgHex !== "#000000" && fn.fills[0] !== dom.bgHex) {
        pushIssue(
          "color",
          "moderate",
          fn.name,
          dom.selector,
          "background-color",
          fn.fills[0],
          dom.bgHex,
          dom.box,
          `Set background color of ${dom.selector} to ${fn.fills[0]}.`,
        );
      }
    }

    if (issues.length >= 45) break;
  }

  return issues;
}

export function inspectDomElementAtPoint(clientX: number, clientY: number): DomElementInspect | null {
  const el = document.elementFromPoint(clientX, clientY);
  if (!el || isAudititElement(el)) return null;

  const cs = window.getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const cssVariables: Record<string, string> = {};

  for (let i = 0; i < cs.length; i++) {
    const prop = cs[i];
    if (prop.startsWith("--")) {
      const val = cs.getPropertyValue(prop).trim();
      if (val && Object.keys(cssVariables).length < 15) {
        cssVariables[prop] = val;
      }
    }
  }

  return {
    selector: buildCssSelector(el),
    tag: el.tagName.toLowerCase(),
    text: el.textContent?.trim().slice(0, 80) ?? "",
    rect: {
      x: Math.round(r.left + window.scrollX),
      y: Math.round(r.top + window.scrollY),
      width: Math.round(r.width),
      height: Math.round(r.height),
    },
    color: normalizeColorString(cs.color),
    backgroundColor: normalizeColorString(cs.backgroundColor),
    fontFamily: cs.fontFamily.split(",")[0]?.replace(/['"]/g, "").trim() ?? cs.fontFamily,
    fontSize: cs.fontSize,
    fontWeight: cs.fontWeight,
    lineHeight: cs.lineHeight,
    borderRadius: cs.borderRadius,
    padding: `${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft}`,
    cssVariables,
  };
}
