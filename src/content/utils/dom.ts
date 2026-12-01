import type { BoundingBox } from "../../shared/types.ts";

export const AUDITIT_ROOT_ID = "auditit-extension-root";

export function isAudititElement(el: Element | null): boolean {
  if (!el) return false;
  return Boolean(el.closest(`#${AUDITIT_ROOT_ID}`));
}

export function isElementVisible(el: Element): boolean {
  if (isAudititElement(el)) return false;
  const style = window.getComputedStyle(el);
  if (
    style.display === "none" ||
    style.visibility === "hidden" ||
    (style.opacity !== "" && Number(style.opacity) === 0)
  ) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0.5 && rect.height > 0.5;
}

export function getPageBoundingBox(el: Element): BoundingBox {
  const rect = el.getBoundingClientRect();
  return {
    x: Math.round(rect.left + window.scrollX),
    y: Math.round(rect.top + window.scrollY),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

export function buildCssSelector(el: Element | null): string {
  if (!el || el.nodeType !== 1) return "";
  if (el.id && /^[a-zA-Z][\w:-]*$/.test(el.id)) {
    return `#${el.id}`;
  }
  const parts: string[] = [];
  let cur: Element | null = el;
  let depth = 0;
  while (cur && cur.tagName.toLowerCase() !== "html" && depth < 4) {
    let part = cur.tagName.toLowerCase();
    if (cur.id && /^[a-zA-Z][\w:-]*$/.test(cur.id)) {
      part = `#${cur.id}`;
      parts.unshift(part);
      break;
    }
    const parent: Element | null = cur.parentElement;
    if (parent) {
      const sameTag = Array.from(parent.children).filter(
        (c: Element) => c.tagName === cur?.tagName,
      );
      if (sameTag.length > 1) {
        part += `:nth-of-type(${sameTag.indexOf(cur) + 1})`;
      }
    }
    parts.unshift(part);
    cur = parent;
    depth++;
  }
  return parts.join(" > ");
}

export function parseRgba(color: string): [number, number, number, number] | null {
  const m = color.match(
    /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i,
  );
  if (!m) return null;
  return [
    Number(m[1]),
    Number(m[2]),
    Number(m[3]),
    m[4] !== undefined ? Number(m[4]) : 1,
  ];
}

export function rgbaToHex(rgba: [number, number, number, number]): string {
  const toHex = (v: number) =>
    Math.max(0, Math.min(255, Math.round(v)))
      .toString(16)
      .padStart(2, "0");
  return `#${toHex(rgba[0])}${toHex(rgba[1])}${toHex(rgba[2])}`.toUpperCase();
}

export function normalizeColorString(color: string): string {
  const rgba = parseRgba(color);
  if (!rgba) return color.trim().toUpperCase();
  return rgbaToHex(rgba);
}

export function blendOver(
  fg: [number, number, number, number],
  bg: [number, number, number, number],
): [number, number, number, number] {
  const a = fg[3];
  return [
    fg[0] * a + bg[0] * (1 - a),
    fg[1] * a + bg[1] * (1 - a),
    fg[2] * a + bg[2] * (1 - a),
    1,
  ];
}

export function resolveEffectiveBackground(el: Element): [number, number, number, number] {
  const layers: Array<[number, number, number, number]> = [];
  let cur: Element | null = el;
  while (cur) {
    const bg = parseRgba(window.getComputedStyle(cur).backgroundColor);
    if (bg && bg[3] > 0) {
      layers.unshift(bg);
      if (bg[3] >= 0.999) break;
    }
    cur = cur.parentElement;
  }
  let acc: [number, number, number, number] = [255, 255, 255, 1];
  for (const layer of layers) {
    acc = blendOver(layer, acc);
  }
  return acc;
}

export function relativeLuminance(rgb: [number, number, number]): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(rgb[0]) + 0.7152 * toLinear(rgb[1]) + 0.0722 * toLinear(rgb[2]);
}

export function wcagContrastRatio(
  c1: [number, number, number],
  c2: [number, number, number],
): number {
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Simplified APCA (Accessible Perceptual Contrast Algorithm) Lc estimate.
 * Returns absolute Lc value (0-108 scale).
 */
export function apcaLc(
  textRgb: [number, number, number],
  bgRgb: [number, number, number],
): number {
  const f = (c: number) => Math.pow(c / 255, 2.4);
  let yTxt = 0.2126729 * f(textRgb[0]) + 0.7151522 * f(textRgb[1]) + 0.072175 * f(textRgb[2]);
  let yBg = 0.2126729 * f(bgRgb[0]) + 0.7151522 * f(bgRgb[1]) + 0.072175 * f(bgRgb[2]);

  const softClamp = (y: number) => (y > 0.022 ? y : y + Math.pow(0.022 - y, 1.414));
  yTxt = softClamp(yTxt);
  yBg = softClamp(yBg);

  if (Math.abs(yBg - yTxt) < 0.0005) return 0;

  let sapc = 0;
  if (yBg > yTxt) {
    sapc = (Math.pow(yBg, 0.56) - Math.pow(yTxt, 0.57)) * 1.14;
    return sapc < 0.1 ? 0 : Math.round((sapc - 0.027) * 1000) / 10;
  }
  sapc = (Math.pow(yBg, 0.65) - Math.pow(yTxt, 0.62)) * 1.14;
  return sapc > -0.1 ? 0 : Math.round(Math.abs(sapc + 0.027) * 1000) / 10;
}

export async function sendRuntimeMessage<T = unknown>(message: unknown): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      const err = chrome.runtime.lastError;
      if (err) {
        reject(new Error(err.message));
        return;
      }
      resolve(response as T);
    });
  });
}

export function sanitizePageHtml(): string {
  const clone = document.documentElement.cloneNode(true) as HTMLElement;
  clone
    .querySelectorAll(`#${AUDITIT_ROOT_ID}, script, style, noscript, svg, template`)
    .forEach((node) => node.remove());
  return clone.outerHTML;
}

export function extractPageSeoMeta() {
  const getMeta = (selector: string): string =>
    document.querySelector(selector)?.getAttribute("content")?.trim() ?? "";
  const h1s = Array.from(document.querySelectorAll("h1")).filter((h) => !isAudititElement(h));
  return {
    title: document.title.trim(),
    description: getMeta('meta[name="description"]'),
    canonical:
      document.querySelector('link[rel="canonical"]')?.getAttribute("href")?.trim() ?? "",
    robots: getMeta('meta[name="robots"]'),
    lang: document.documentElement.lang?.trim() ?? "",
    h1Count: h1s.length,
    h1Text: h1s[0]?.textContent?.trim() ?? "",
    ogTitle: getMeta('meta[property="og:title"]'),
    ogDescription: getMeta('meta[property="og:description"]'),
    ogImage: getMeta('meta[property="og:image"]'),
    twitterCard: getMeta('meta[name="twitter:card"]'),
  };
}
