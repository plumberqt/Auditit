import type { FigmaFrameInfo, FigmaPageInfo } from "../shared/types.ts";

export interface ParsedFigmaUrl {
  fileKey: string | null;
  nodeId: string | null;
}

export function parseFigmaUrl(input: string): ParsedFigmaUrl {
  const trimmed = input.trim();
  if (!trimmed) return { fileKey: null, nodeId: null };

  const keyMatch = trimmed.match(/figma\.com\/(?:file|design|proto)\/([a-zA-Z0-9]+)/i);
  const fileKey = keyMatch?.[1] ?? (/^[a-zA-Z0-9]{15,}$/.test(trimmed) ? trimmed : null);

  let nodeId: string | null = null;
  try {
    const url = new URL(trimmed);
    const rawNodeId = url.searchParams.get("node-id");
    if (rawNodeId) {
      nodeId = rawNodeId.replace(/-/g, ":");
    }
  } catch {
    const nodeMatch = trimmed.match(/node-id=([^&]+)/i);
    if (nodeMatch?.[1]) {
      nodeId = decodeURIComponent(nodeMatch[1]).replace(/-/g, ":");
    }
  }

  return { fileKey, nodeId };
}

interface RawFigmaNode {
  id: string;
  name: string;
  type: string;
  absoluteBoundingBox?: { x: number; y: number; width: number; height: number };
  children?: RawFigmaNode[];
}

async function figmaFetchJson<T>(path: string, token: string): Promise<T> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    throw new Error("Figma Personal Access Token is required.");
  }

  const res = await fetch(`https://api.figma.com/v1${path}`, {
    headers: {
      "X-Figma-Token": cleanToken,
    },
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    if (res.status === 403 || res.status === 401) {
      throw new Error("Invalid or unauthorized Figma token (HTTP " + res.status + ").");
    }
    if (res.status === 404) {
      throw new Error("Figma file or node not found (HTTP 404). Check URL and token permissions.");
    }
    throw new Error(`Figma API error HTTP ${res.status}: ${body.slice(0, 160)}`);
  }

  return (await res.json()) as T;
}

export async function fetchFigmaFilePages(
  fileKey: string,
  token: string,
): Promise<{ fileName: string; pages: FigmaPageInfo[] }> {
  const data = await figmaFetchJson<{
    name: string;
    document?: { children?: RawFigmaNode[] };
  }>(`/files/${encodeURIComponent(fileKey)}?depth=2`, token);

  const pages: FigmaPageInfo[] = (data.document?.children ?? []).map((page) => {
    const frames: FigmaFrameInfo[] = [];
    for (const child of page.children ?? []) {
      if (child.type === "FRAME" || child.type === "COMPONENT" || child.type === "SECTION") {
        if (child.type === "SECTION" && child.children?.length) {
          for (const nested of child.children) {
            if (nested.type === "FRAME" || nested.type === "COMPONENT") {
              frames.push({
                id: nested.id,
                name: `${child.name} / ${nested.name}`,
                width: Math.round(nested.absoluteBoundingBox?.width ?? 0),
                height: Math.round(nested.absoluteBoundingBox?.height ?? 0),
              });
            }
          }
        } else {
          frames.push({
            id: child.id,
            name: child.name,
            width: Math.round(child.absoluteBoundingBox?.width ?? 0),
            height: Math.round(child.absoluteBoundingBox?.height ?? 0),
          });
        }
      }
    }
    return {
      id: page.id,
      name: page.name,
      frames,
    };
  });

  return { fileName: data.name, pages };
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return `data:${blob.type || "image/png"};base64,${btoa(binary)}`;
}

export async function fetchFigmaFrameBundle(
  fileKey: string,
  nodeId: string,
  token: string,
  scale = 2,
): Promise<{
  document: unknown;
  imageDataUrl: string;
}> {
  const encodedKey = encodeURIComponent(fileKey);
  const encodedNode = encodeURIComponent(nodeId);

  const [nodesRes, imagesRes] = await Promise.all([
    figmaFetchJson<{ nodes?: Record<string, { document?: unknown }> }>(
      `/files/${encodedKey}/nodes?ids=${encodedNode}`,
      token,
    ),
    figmaFetchJson<{ images?: Record<string, string | null>; err?: string }>(
      `/images/${encodedKey}?ids=${encodedNode}&scale=${scale}&format=png`,
      token,
    ),
  ]);

  const doc = nodesRes.nodes?.[nodeId]?.document;
  if (!doc) {
    throw new Error(`Figma node ${nodeId} was not returned by /nodes endpoint.`);
  }

  const imageUrl = imagesRes.images?.[nodeId];
  if (!imageUrl) {
    throw new Error(imagesRes.err || `Figma could not render image for node ${nodeId}.`);
  }

  const imgRes = await fetch(imageUrl);
  if (!imgRes.ok) {
    throw new Error(`Failed to download rendered Figma frame image (HTTP ${imgRes.status}).`);
  }
  const imageDataUrl = await blobToDataUrl(await imgRes.blob());

  return {
    document: doc,
    imageDataUrl,
  };
}
