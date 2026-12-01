import type { WebSeoMeta } from "../shared/types.ts";

const savedZoomByTab = new Map<number, number>();
let lastCaptureTimestamp = 0;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function captureVisibleTabSafe(windowId: number): Promise<string> {
  const now = Date.now();
  const minInterval = 550; // Respect Chrome MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND (~2/sec)
  const delta = now - lastCaptureTimestamp;
  if (delta < minInterval) {
    await sleep(minInterval - delta);
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const dataUrl = await chrome.tabs.captureVisibleTab(windowId, {
        format: "png",
      });
      lastCaptureTimestamp = Date.now();
      return dataUrl;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/MAX_CAPTURE_VISIBLE_TAB|rate|quota/i.test(msg) && attempt < 2) {
        await sleep(650 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
  throw new Error("Failed to capture visible tab after retries.");
}

export async function setTabZoomForWidth(tabId: number, targetWidth: number): Promise<number> {
  if (!savedZoomByTab.has(tabId)) {
    const current = await chrome.tabs.getZoom(tabId);
    savedZoomByTab.set(tabId, current);
  }
  const [{ result: currentWidth }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => window.innerWidth,
  });
  const baseZoom = await chrome.tabs.getZoom(tabId);
  const measured = typeof currentWidth === "number" && currentWidth > 0 ? currentWidth : targetWidth;
  const unzoomedWidth = measured * baseZoom;
  const nextZoom = Math.min(3, Math.max(0.25, unzoomedWidth / targetWidth));
  await chrome.tabs.setZoom(tabId, nextZoom);
  await sleep(300);
  return nextZoom;
}

export async function restoreTabZoom(tabId: number): Promise<void> {
  const original = savedZoomByTab.get(tabId);
  if (original !== undefined) {
    savedZoomByTab.delete(tabId);
    await chrome.tabs.setZoom(tabId, original).catch(() => undefined);
  }
}

export interface TargetCaptureBundle {
  targetUrl: string;
  tiles: Array<{
    dataUrl: string;
    scrollY: number;
    viewportWidth: number;
    viewportHeight: number;
    fullHeight: number;
    dpr: number;
  }>;
  html: string;
  seo: WebSeoMeta;
}

async function waitForTabComplete(tabId: number, timeoutMs = 20_000): Promise<void> {
  const existing = await chrome.tabs.get(tabId);
  if (existing.status === "complete") {
    await sleep(700);
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error("Target URL took too long to load."));
    }, timeoutMs);

    const onUpdated = (updatedTabId: number, changeInfo: chrome.tabs.TabChangeInfo) => {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }
    };

    chrome.tabs.onUpdated.addListener(onUpdated);
  });

  await sleep(900);
}

export async function captureTargetPageForWebDiff(
  originTab: chrome.tabs.Tab,
  targetUrl: string,
  viewportWidth: number,
): Promise<TargetCaptureBundle> {
  if (!originTab.id || !originTab.windowId) {
    throw new Error("Active tab information is unavailable.");
  }

  const parsed = new URL(targetUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Target URL must start with http:// or https://");
  }

  const tempTab = await chrome.tabs.create({
    url: targetUrl,
    windowId: originTab.windowId,
    active: true,
    index: (originTab.index ?? 0) + 1,
  });

  if (!tempTab.id) {
    throw new Error("Could not create temporary tab for target URL.");
  }

  const tempTabId = tempTab.id;

  try {
    await waitForTabComplete(tempTabId);
    await setTabZoomForWidth(tempTabId, viewportWidth).catch(() => undefined);

    // Freeze animations and inspect scroll dimensions inside target tab
    const [{ result: metaInfo }] = await chrome.scripting.executeScript({
      target: { tabId: tempTabId },
      func: () => {
        const styleId = "__auditit_capture_freeze";
        let styleEl = document.getElementById(styleId) as HTMLStyleElement | null;
        if (!styleEl) {
          styleEl = document.createElement("style");
          styleEl.id = styleId;
          styleEl.textContent = `
            *, *::before, *::after {
              animation-duration: 0s !important;
              animation-delay: 0s !important;
              transition-duration: 0s !important;
              scroll-behavior: auto !important;
            }
          `;
          document.head.appendChild(styleEl);
        }

        const getMeta = (selector: string): string =>
          document.querySelector(selector)?.getAttribute("content")?.trim() ?? "";

        const h1s = Array.from(document.querySelectorAll("h1"));
        const seo: WebSeoMeta = {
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

        const clone = document.documentElement.cloneNode(true) as HTMLElement;
        clone
          .querySelectorAll("script, style, noscript, svg, template")
          .forEach((node) => node.remove());

        return {
          fullHeight: Math.min(
            Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0),
            12000,
          ),
          viewportWidth: window.innerWidth,
          viewportHeight: window.innerHeight,
          dpr: window.devicePixelRatio || 1,
          seo,
          html: clone.outerHTML,
        };
      },
    });

    if (!metaInfo) {
      throw new Error("Could not read layout metrics from target URL.");
    }

    const step = Math.max(200, metaInfo.viewportHeight);
    const maxY = Math.max(0, metaInfo.fullHeight - metaInfo.viewportHeight);
    const scrollPositions: number[] = [];
    for (let y = 0; y <= maxY; y += step) {
      scrollPositions.push(y);
    }
    if (scrollPositions[scrollPositions.length - 1] !== maxY) {
      scrollPositions.push(maxY);
    }

    const tiles: TargetCaptureBundle["tiles"] = [];
    for (const scrollY of scrollPositions.slice(0, 14)) {
      await chrome.scripting.executeScript({
        target: { tabId: tempTabId },
        args: [scrollY],
        func: (y: number) => {
          window.scrollTo(0, y);
        },
      });
      await sleep(220);
      const dataUrl = await captureVisibleTabSafe(originTab.windowId);
      tiles.push({
        dataUrl,
        scrollY,
        viewportWidth: metaInfo.viewportWidth,
        viewportHeight: metaInfo.viewportHeight,
        fullHeight: metaInfo.fullHeight,
        dpr: metaInfo.dpr,
      });
    }

    return {
      targetUrl,
      tiles,
      html: metaInfo.html,
      seo: metaInfo.seo,
    };
  } finally {
    await chrome.tabs.update(originTab.id, { active: true }).catch(() => undefined);
    await chrome.tabs.remove(tempTabId).catch(() => undefined);
  }
}
