import { AUDITIT_ROOT_ID, sendRuntimeMessage } from "../utils/dom.ts";

export interface CaptureTile {
  dataUrl: string;
  scrollY: number;
  viewportWidth: number;
  viewportHeight: number;
  fullHeight: number;
  dpr: number;
}

export interface FullPageCaptureResult {
  dataUrl: string;
  width: number;
  height: number;
  dpr: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode captured tile image."));
    img.src = src;
  });
}

export async function stitchCaptureTiles(tiles: CaptureTile[]): Promise<FullPageCaptureResult> {
  if (tiles.length === 0) {
    throw new Error("No capture tiles provided.");
  }

  const first = tiles[0];
  const dpr = first.dpr || 1;
  const widthPx = Math.round(first.viewportWidth * dpr);
  const fullHeightPx = Math.round(first.fullHeight * dpr);

  const canvas = document.createElement("canvas");
  canvas.width = widthPx;
  canvas.height = fullHeightPx;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Unable to initialize 2D canvas context for stitching.");
  }

  for (const tile of tiles) {
    const img = await loadImage(tile.dataUrl);
    const destY = Math.round(tile.scrollY * dpr);
    ctx.drawImage(img, 0, destY, widthPx, img.height);
  }

  return {
    dataUrl: canvas.toDataURL("image/png"),
    width: widthPx,
    height: fullHeightPx,
    dpr,
  };
}

export async function captureFullCurrentPage(maxHeightCss = 10_000): Promise<FullPageCaptureResult> {
  const rootEl = document.getElementById(AUDITIT_ROOT_ID) as HTMLElement | null;
  const prevRootDisplay = rootEl?.style.display ?? "";
  const originalScrollX = window.scrollX;
  const originalScrollY = window.scrollY;

  const freezeStyle = document.createElement("style");
  freezeStyle.id = "__auditit_fullpage_freeze";
  freezeStyle.textContent = `
    *, *::before, *::after {
      animation-duration: 0s !important;
      animation-delay: 0s !important;
      transition-duration: 0s !important;
      scroll-behavior: auto !important;
      backdrop-filter: none !important;
    }
    html, body {
      scroll-behavior: auto !important;
    }
  `;
  document.head.appendChild(freezeStyle);

  const fixedHidden: Array<{ el: HTMLElement; visibility: string }> = [];
  const stickyReset: Array<{ el: HTMLElement; position: string }> = [];

  try {
    if (rootEl) rootEl.style.display = "none";

    // Inspect fixed & sticky elements after initial scroll=0
    window.scrollTo(0, 0);
    await sleep(120);

    const allEls = Array.from(document.querySelectorAll<HTMLElement>("body *"));
    for (const el of allEls) {
      if (el.id === AUDITIT_ROOT_ID || el.closest(`#${AUDITIT_ROOT_ID}`)) continue;
      const cs = window.getComputedStyle(el);
      if (cs.position === "sticky") {
        stickyReset.push({ el, position: el.style.position });
        el.style.position = "relative";
      }
    }

    const fullHeight = Math.min(
      Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0),
      maxHeightCss,
    );
    const viewportHeight = window.innerHeight;
    const viewportWidth = window.innerWidth;
    const dpr = window.devicePixelRatio || 1;
    const maxY = Math.max(0, fullHeight - viewportHeight);

    const positions: number[] = [];
    for (let y = 0; y <= maxY; y += Math.max(200, viewportHeight)) {
      positions.push(y);
    }
    if (positions[positions.length - 1] !== maxY) {
      positions.push(maxY);
    }

    const tiles: CaptureTile[] = [];
    for (let i = 0; i < positions.length; i++) {
      const y = positions[i];
      if (i === 1) {
        // Hide fixed headers/banners after top frame so they don't repeat down every slice
        for (const el of allEls) {
          if (el.id === AUDITIT_ROOT_ID || el.closest(`#${AUDITIT_ROOT_ID}`)) continue;
          if (window.getComputedStyle(el).position === "fixed") {
            fixedHidden.push({ el, visibility: el.style.visibility });
            el.style.visibility = "hidden";
          }
        }
      }
      window.scrollTo(0, y);
      await sleep(220);

      const res = await sendRuntimeMessage<{ ok: boolean; dataUrl?: string; error?: string }>({
        type: "AUDITIT_CAPTURE_VISIBLE",
      });
      if (!res.ok || !res.dataUrl) {
        throw new Error(res.error || "Failed to capture tab frame.");
      }

      tiles.push({
        dataUrl: res.dataUrl,
        scrollY: y,
        viewportWidth,
        viewportHeight,
        fullHeight,
        dpr,
      });
    }

    return await stitchCaptureTiles(tiles);
  } finally {
    for (const item of fixedHidden) {
      item.el.style.visibility = item.visibility;
    }
    for (const item of stickyReset) {
      item.el.style.position = item.position;
    }
    freezeStyle.remove();
    window.scrollTo(originalScrollX, originalScrollY);
    if (rootEl) rootEl.style.display = prevRootDisplay;
  }
}

export async function captureViewportSnapshotBase64(): Promise<{
  dataUrl: string;
  base64Data: string;
}> {
  const rootEl = document.getElementById(AUDITIT_ROOT_ID) as HTMLElement | null;
  const prevDisplay = rootEl?.style.display ?? "";
  try {
    if (rootEl) rootEl.style.display = "none";
    await sleep(90);
    const res = await sendRuntimeMessage<{ ok: boolean; dataUrl?: string; error?: string }>({
      type: "AUDITIT_CAPTURE_VISIBLE",
    });
    if (!res.ok || !res.dataUrl) {
      throw new Error(res.error || "Viewport screenshot failed.");
    }
    const base64Data = res.dataUrl.split(",")[1] ?? "";
    return { dataUrl: res.dataUrl, base64Data };
  } finally {
    if (rootEl) rootEl.style.display = prevDisplay;
  }
}
