import type { PixelDiffBox } from "../../shared/types.ts";

export interface RawRgbaImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface PixelDiffComputeOptions {
  threshold?: number; // per-pixel RGB Euclidean threshold (default 32)
  dilationRadius?: number; // morphological dilation radius in scaled px (default 3)
  minRegionArea?: number; // minimum bounding box area (default 40)
  maxBoxes?: number;
}

export function computePixelDiffBoxes(
  imgA: RawRgbaImage,
  imgB: RawRgbaImage,
  options: PixelDiffComputeOptions = {},
): {
  width: number;
  height: number;
  changedMask: Uint8Array;
  mismatchRatio: number;
  boxes: PixelDiffBox[];
} {
  const width = Math.min(imgA.width, imgB.width);
  const height = Math.min(imgA.height, imgB.height);
  const threshold = options.threshold ?? 32;
  const radius = options.dilationRadius ?? 3;
  const minArea = options.minRegionArea ?? 48;
  const maxBoxes = options.maxBoxes ?? 25;

  const diffMask = new Uint8Array(width * height);
  let totalChanged = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idxA = (y * imgA.width + x) * 4;
      const idxB = (y * imgB.width + x) * 4;
      const dr = imgA.data[idxA] - imgB.data[idxB];
      const dg = imgA.data[idxA + 1] - imgB.data[idxB + 1];
      const db = imgA.data[idxA + 2] - imgB.data[idxB + 2];
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);
      if (dist > threshold) {
        diffMask[y * width + x] = 1;
        totalChanged++;
      }
    }
  }

  // Dilate mask to connect adjacent changed pixels into semantic regions
  const dilated = new Uint8Array(width * height);
  if (radius <= 0) {
    dilated.set(diffMask);
  } else {
    for (let y = 0; y < height; y++) {
      const yMin = Math.max(0, y - radius);
      const yMax = Math.min(height - 1, y + radius);
      for (let x = 0; x < width; x++) {
        if (diffMask[y * width + x] === 0) continue;
        const xMin = Math.max(0, x - radius);
        const xMax = Math.min(width - 1, x + radius);
        for (let yy = yMin; yy <= yMax; yy++) {
          const row = yy * width;
          for (let xx = xMin; xx <= xMax; xx++) {
            dilated[row + xx] = 1;
          }
        }
      }
    }
  }

  // BFS connected components
  const visited = new Uint8Array(width * height);
  const rawBoxes: Array<{
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
    changedPixels: number;
  }> = [];

  const queueX = new Int32Array(width * height);
  const queueY = new Int32Array(width * height);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const startIdx = y * width + x;
      if (dilated[startIdx] === 0 || visited[startIdx] === 1) continue;

      let head = 0;
      let tail = 0;
      queueX[tail] = x;
      queueY[tail] = y;
      tail++;
      visited[startIdx] = 1;

      let minX = x;
      let minY = y;
      let maxX = x;
      let maxY = y;
      let changedPixels = 0;

      while (head < tail) {
        const cx = queueX[head];
        const cy = queueY[head];
        head++;

        const cIdx = cy * width + cx;
        if (diffMask[cIdx] === 1) changedPixels++;
        if (cx < minX) minX = cx;
        if (cy < minY) minY = cy;
        if (cx > maxX) maxX = cx;
        if (cy > maxY) maxY = cy;

        const neighbors: [number, number][] = [
          [cx - 1, cy],
          [cx + 1, cy],
          [cx, cy - 1],
          [cx, cy + 1],
        ];
        for (const [nx, ny] of neighbors) {
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const nIdx = ny * width + nx;
          if (dilated[nIdx] === 1 && visited[nIdx] === 0) {
            visited[nIdx] = 1;
            queueX[tail] = nx;
            queueY[tail] = ny;
            tail++;
          }
        }
      }

      const bw = maxX - minX + 1;
      const bh = maxY - minY + 1;
      if (bw * bh >= minArea && changedPixels > 0) {
        rawBoxes.push({ minX, minY, maxX, maxY, changedPixels });
      }
    }
  }

  rawBoxes.sort((a, b) => b.changedPixels - a.changedPixels);
  const boxes: PixelDiffBox[] = rawBoxes.slice(0, maxBoxes).map((b, idx) => {
    const bw = b.maxX - b.minX + 1;
    const bh = b.maxY - b.minY + 1;
    const changeRatio = Math.min(1, b.changedPixels / Math.max(1, bw * bh));
    return {
      id: `pdiff_${idx + 1}`,
      number: idx + 1,
      x: b.minX,
      y: b.minY,
      width: bw,
      height: bh,
      changedPixels: b.changedPixels,
      changeRatio,
      severity:
        changeRatio > 0.45 || b.changedPixels > 3000
          ? "critical"
          : changeRatio > 0.2
            ? "serious"
            : "moderate",
    };
  });

  return {
    width,
    height,
    changedMask: diffMask,
    mismatchRatio: totalChanged / Math.max(1, width * height),
    boxes,
  };
}

function loadImg(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load image for pixel diff."));
    img.src = dataUrl;
  });
}

export async function diffScreenshotsInBrowser(
  liveDataUrl: string,
  targetDataUrl: string,
): Promise<{
  mismatchPercent: number;
  boxes: PixelDiffBox[];
  overlayDataUrl: string;
}> {
  const [imgA, imgB] = await Promise.all([loadImg(liveDataUrl), loadImg(targetDataUrl)]);
  const maxWidth = Math.min(imgA.width, imgB.width, 960);
  const scale = maxWidth / Math.max(1, Math.min(imgA.width, imgB.width));
  const scaledHeight = Math.max(
    1,
    Math.round(Math.min(imgA.height, imgB.height) * scale),
  );

  const canvasA = document.createElement("canvas");
  canvasA.width = maxWidth;
  canvasA.height = scaledHeight;
  const ctxA = canvasA.getContext("2d")!;
  ctxA.drawImage(imgA, 0, 0, maxWidth, Math.round(imgA.height * scale));

  const canvasB = document.createElement("canvas");
  canvasB.width = maxWidth;
  canvasB.height = scaledHeight;
  const ctxB = canvasB.getContext("2d")!;
  ctxB.drawImage(imgB, 0, 0, maxWidth, Math.round(imgB.height * scale));

  const dataA = ctxA.getImageData(0, 0, maxWidth, scaledHeight);
  const dataB = ctxB.getImageData(0, 0, maxWidth, scaledHeight);

  const diff = computePixelDiffBoxes(
    { width: maxWidth, height: scaledHeight, data: dataA.data },
    { width: maxWidth, height: scaledHeight, data: dataB.data },
  );

  // Render translucent heatmap overlay
  const outCanvas = document.createElement("canvas");
  outCanvas.width = maxWidth;
  outCanvas.height = scaledHeight;
  const outCtx = outCanvas.getContext("2d")!;
  outCtx.drawImage(canvasA, 0, 0);
  const outImg = outCtx.getImageData(0, 0, maxWidth, scaledHeight);
  for (let i = 0; i < diff.changedMask.length; i++) {
    if (diff.changedMask[i] === 1) {
      const p = i * 4;
      outImg.data[p] = Math.round(outImg.data[p] * 0.35 + 244 * 0.65);
      outImg.data[p + 1] = Math.round(outImg.data[p + 1] * 0.35 + 63 * 0.65);
      outImg.data[p + 2] = Math.round(outImg.data[p + 2] * 0.35 + 94 * 0.65);
    }
  }
  outCtx.putImageData(outImg, 0, 0);

  // Convert bounding boxes back to page CSS coordinates using inverse scale / DPR
  const dpr = window.devicePixelRatio || 1;
  const cssScale = imgA.width / dpr / maxWidth;
  const pageBoxes = diff.boxes.map((b) => ({
    ...b,
    x: Math.round(b.x * cssScale),
    y: Math.round(b.y * cssScale),
    width: Math.round(b.width * cssScale),
    height: Math.round(b.height * cssScale),
  }));

  return {
    mismatchPercent: Math.round(diff.mismatchRatio * 10000) / 100,
    boxes: pageBoxes,
    overlayDataUrl: outCanvas.toDataURL("image/png"),
  };
}
