import React, { useEffect, useRef, useState } from "react";
import {
  Accessibility,
  Bot,
  Camera,
  Copy,
  Download,
  Figma,
  FileSpreadsheet,
  FileText,
  GitCompare,
  History,
  Layers,
  Moon,
  Sparkles,
  Sun,
  Type,
  X,
} from "lucide-react";
import { DEFAULT_SETTINGS } from "../../shared/presets.ts";
import type {
  AIResponse,
  AuditIssue,
  AuditSummary,
  AudititSettings,
  DomElementInspect,
  FigmaCompareItem,
  FigmaPageInfo,
  HistoryRecord,
  PixelDiffBox,
  WebDiffResult,
  WebSeoMeta,
} from "../../shared/types.ts";
import { runAccessibilityAudit } from "../audits/a11y-runner.ts";
import { runCopyAudit } from "../audits/copy-linter.ts";
import { runUsabilityAudit } from "../audits/ux-linter.ts";
import {
  captureFullCurrentPage,
  captureViewportSnapshotBase64,
  stitchCaptureTiles,
  type CaptureTile,
} from "../capture/full-page.ts";
import {
  compareSeoMeta,
  computeHtmlLineDiff,
  computePageSimilarityScore,
  formatHtmlForDiff,
} from "../diff/dom-source-diff.ts";
import {
  collectLiveDomSpecNodes,
  compareFigmaNodesToDom,
  flattenFigmaTree,
  inspectDomElementAtPoint,
} from "../diff/figma-dom-diff.ts";
import { diffScreenshotsInBrowser } from "../diff/pixel-diff.ts";
import {
  buildFigmaFixPrompt,
  buildFixPrompt,
  buildWebDiffRevertPrompt,
  exportAuditToJson,
  exportAuditToMarkdown,
  exportAuditToXlsx,
  openPrintableHtmlReport,
} from "../export/reports.ts";
import {
  extractPageSeoMeta,
  sanitizePageHtml,
  sendRuntimeMessage,
} from "../utils/dom.ts";
import {
  FigmaStageOverlay,
  IssuePinsOverlay,
  WebDiffOverlay,
} from "./Overlays.tsx";
import { ProvidersTab } from "./ProvidersTab.tsx";

type MainTab = "audits" | "web-diff" | "figma" | "ai" | "history";

function extractFigmaUrlParts(raw: string): { fileKey: string | null; nodeId: string | null } {
  const keyMatch = raw.match(/figma\.com\/(?:file|design|proto)\/([a-zA-Z0-9]+)/i);
  const fileKey = keyMatch?.[1] ?? (/^[a-zA-Z0-9]{15,}$/.test(raw.trim()) ? raw.trim() : null);
  let nodeId: string | null = null;
  try {
    const u = new URL(raw);
    const nid = u.searchParams.get("node-id");
    if (nid) nodeId = nid.replace(/-/g, ":");
  } catch {
    // ignore
  }
  return { fileKey, nodeId };
}

export const FloatingPanel: React.FC<{
  visible: boolean;
  onClose: () => void;
}> = ({ visible, onClose }) => {
  const [tab, setTab] = useState<MainTab>("audits");
  const [settings, setSettings] = useState<AudititSettings>(DEFAULT_SETTINGS);
  const [history, setHistory] = useState<HistoryRecord[]>([]);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Audits state
  const [a11yDeep, setA11yDeep] = useState(false);
  const [auditSummary, setAuditSummary] = useState<AuditSummary | null>(null);
  const [selectedIssueId, setSelectedIssueId] = useState<string | null>(null);

  // Web Diff state
  const [webDiffUrl, setWebDiffUrl] = useState("");
  const [webDiffResult, setWebDiffResult] = useState<WebDiffResult | null>(null);
  const [webDiffSubTab, setWebDiffSubTab] = useState<"visual" | "seo" | "source">("visual");
  const [selectedDiffBoxId, setSelectedDiffBoxId] = useState<string | null>(null);

  // Figma Diff state
  const [figmaToken, setFigmaToken] = useState("");
  const [figmaUrl, setFigmaUrl] = useState("");
  const [figmaFileKey, setFigmaFileKey] = useState<string | null>(null);
  const [figmaPages, setFigmaPages] = useState<FigmaPageInfo[]>([]);
  const [selectedPageId, setSelectedPageId] = useState("");
  const [selectedFrameId, setSelectedFrameId] = useState("");
  const [figmaImageUrl, setFigmaImageUrl] = useState<string | null>(null);
  const [figmaIssues, setFigmaIssues] = useState<FigmaCompareItem[]>([]);
  const [figmaMode, setFigmaMode] = useState<"issues" | "inspect" | "wipe" | "opacity">("issues");
  const [wipePercent, setWipePercent] = useState(50);
  const [opacityPercent, setOpacityPercent] = useState(55);
  const [figmaOffset, setFigmaOffset] = useState({ x: 0, y: 0 });
  const [selectedFigmaIssueId, setSelectedFigmaIssueId] = useState<string | null>(null);
  const [inspectedDom, setInspectedDom] = useState<DomElementInspect | null>(null);

  // Panel drag offset
  const [panelPos, setPanelPos] = useState<{ right: number; top: number }>({
    right: 20,
    top: 20,
  });
  const dragRef = useRef<{ startX: number; startY: number; origRight: number; origTop: number } | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await sendRuntimeMessage<{ ok: boolean; settings?: AudititSettings }>({
          type: "AUDITIT_GET_SETTINGS",
        });
        if (res?.ok && res.settings) {
          setSettings(res.settings);
          setFigmaToken(res.settings.figmaToken || "");
          setFigmaUrl(res.settings.lastFigmaUrl || "");
          setWebDiffUrl(res.settings.lastWebDiffUrl || "");
        }
        const hRes = await sendRuntimeMessage<{ ok: boolean; history?: HistoryRecord[] }>({
          type: "AUDITIT_GET_HISTORY",
        });
        if (hRes?.ok && hRes.history) setHistory(hRes.history);
      } catch {
        // ignore initial load race
      }
    })();
  }, []);

  // Arrow key nudging when Figma Wipe/Opacity active, and hover inspection when Inspect active
  useEffect(() => {
    if (tab !== "figma") return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (figmaMode !== "wipe" && figmaMode !== "opacity") return;
      if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)) return;
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      setFigmaOffset((prev) => ({
        x: prev.x + (e.key === "ArrowRight" ? step : e.key === "ArrowLeft" ? -step : 0),
        y: prev.y + (e.key === "ArrowDown" ? step : e.key === "ArrowUp" ? -step : 0),
      }));
    };

    const onClickInspect = (e: MouseEvent) => {
      if (figmaMode !== "inspect") return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("#auditit-extension-root")) return;
      e.preventDefault();
      e.stopPropagation();
      const info = inspectDomElementAtPoint(e.clientX, e.clientY);
      setInspectedDom(info);
    };

    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("click", onClickInspect, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("click", onClickInspect, true);
    };
  }, [tab, figmaMode]);

  const persistSettings = async (next: AudititSettings) => {
    setSettings(next);
    const res = await sendRuntimeMessage<{ ok: boolean; settings?: AudititSettings }>({
      type: "AUDITIT_SAVE_SETTINGS",
      settings: next,
    });
    if (res?.ok && res.settings) setSettings(res.settings);
  };

  const handleClearCooldowns = async () => {
    const res = await sendRuntimeMessage<{ ok: boolean; settings?: AudititSettings }>({
      type: "AUDITIT_CLEAR_COOLDOWNS",
    });
    if (res?.ok && res.settings) {
      setSettings(res.settings);
      setStatusNotice("All provider cooldowns cleared.");
    }
  };

  const pushHistory = async (record: HistoryRecord) => {
    const res = await sendRuntimeMessage<{ ok: boolean; history?: HistoryRecord[] }>({
      type: "AUDITIT_SAVE_HISTORY",
      record,
    });
    if (res?.ok && res.history) setHistory(res.history);
  };

  const copyText = async (text: string, label: string) => {
    await navigator.clipboard.writeText(text);
    setStatusNotice(`${label} copied to clipboard.`);
    setTimeout(() => setStatusNotice(null), 2500);
  };

  const refreshSettingsFromBackground = async () => {
    const res = await sendRuntimeMessage<{ ok: boolean; settings?: AudititSettings }>({
      type: "AUDITIT_GET_SETTINGS",
    });
    if (res?.ok && res.settings) setSettings(res.settings);
  };

  const runAudit = async (kind: "accessibility" | "usability" | "copy") => {
    setBusyMsg(`Running ${kind} audit...`);
    setStatusNotice(null);
    setSelectedIssueId(null);
    try {
      const hasProviders =
        settings.aiEnabled && settings.providers.some((p) => p.enabled);
      let summary: AuditSummary;
      if (kind === "accessibility") {
        summary = await runAccessibilityAudit({ deep: a11yDeep, useAI: hasProviders });
      } else if (kind === "usability") {
        summary = await runUsabilityAudit({ useAI: hasProviders });
      } else {
        summary = await runCopyAudit({ useAI: hasProviders });
      }
      setAuditSummary(summary);
      await refreshSettingsFromBackground();
      await pushHistory({
        id: summary.id,
        kind: "audit",
        url: summary.url,
        title: `${kind.toUpperCase()} — ${summary.title}`,
        timestamp: summary.timestamp,
        score: summary.score,
        issueCount: summary.totalIssues,
        summary: `${summary.totalIssues} issue(s) found (${summary.bySeverity.critical} critical)`,
      });
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  const handleScreenshotViewport = async () => {
    setBusyMsg("Capturing clean full-page screenshot...");
    try {
      const full = await captureFullCurrentPage();
      await sendRuntimeMessage({
        type: "AUDITIT_DOWNLOAD_FILE",
        filename: `auditit-capture-${Date.now()}.png`,
        dataUrl: full.dataUrl,
      });
      setStatusNotice("Full-page PNG screenshot downloaded.");
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  const runWebDiff = async () => {
    if (!webDiffUrl.trim()) {
      setStatusNotice("Enter a comparison URL (e.g. staging or localhost URL).");
      return;
    }
    setBusyMsg("Capturing live page & target URL for Web Diff...");
    setStatusNotice(null);
    try {
      await persistSettings({ ...settings, lastWebDiffUrl: webDiffUrl.trim() });

      const [liveCapture, liveHtml, liveSeo] = await Promise.all([
        captureFullCurrentPage(6500),
        Promise.resolve(sanitizePageHtml()),
        Promise.resolve(extractPageSeoMeta()),
      ]);

      const remoteRes = await sendRuntimeMessage<{
        ok: boolean;
        error?: string;
        bundle?: {
          targetUrl: string;
          tiles: CaptureTile[];
          html: string;
          seo: WebSeoMeta;
        };
      }>({
        type: "AUDITIT_WEB_DIFF_CAPTURE",
        targetUrl: webDiffUrl.trim(),
        viewportWidth: window.innerWidth,
      });

      if (!remoteRes?.ok || !remoteRes.bundle) {
        throw new Error(remoteRes?.error || "Target page capture failed.");
      }

      const targetFull = await stitchCaptureTiles(remoteRes.bundle.tiles);
      const pixel = await diffScreenshotsInBrowser(liveCapture.dataUrl, targetFull.dataUrl);
      const htmlDiff = computeHtmlLineDiff(
        formatHtmlForDiff(liveHtml),
        formatHtmlForDiff(remoteRes.bundle.html),
      );
      const seoDiff = compareSeoMeta(liveSeo, remoteRes.bundle.seo);
      const similarityScore = computePageSimilarityScore(liveHtml, remoteRes.bundle.html);

      // Optional AI explanation on visual diff
      if (settings.aiEnabled && settings.providers.some((p) => p.enabled) && pixel.boxes.length > 0) {
        try {
          const base64Overlay = pixel.overlayDataUrl.split(",")[1] ?? "";
          const aiRes = await sendRuntimeMessage<AIResponse>({
            type: "AUDITIT_AI_REQUEST",
            request: {
              task: "region_explain",
              systemPrompt:
                "You analyze a visual pixel-diff heatmap (pink/red highlights show changed pixels). Return strict JSON: { regions: [{ number: number, explanation: string }] } summarizing the likely UI/CSS cause for the top changed regions.",
              userPrompt: `Live URL: ${location.href}\nTarget URL: ${webDiffUrl}\nTop diff bounding boxes: ${JSON.stringify(pixel.boxes.slice(0, 8))}`,
              images: base64Overlay
                ? [{ mimeType: "image/png", base64Data: base64Overlay }]
                : undefined,
              jsonMode: true,
              maxTokens: 700,
            },
          });
          if (aiRes?.ok) {
            const parsed = aiRes.json as {
              regions?: Array<{ number?: number; explanation?: string }>;
            };
            for (const reg of parsed?.regions ?? []) {
              const targetBox = pixel.boxes.find((b) => b.number === reg.number);
              if (targetBox && reg.explanation) {
                targetBox.aiExplanation = reg.explanation;
              }
            }
          }
          await refreshSettingsFromBackground();
        } catch {
          // ignore optional AI enrichment failure
        }
      }

      const diffResult: WebDiffResult = {
        id: `wdiff_${Date.now()}`,
        liveUrl: location.href,
        targetUrl: webDiffUrl.trim(),
        timestamp: Date.now(),
        similarityScore,
        overallMismatchPercent: pixel.mismatchPercent,
        boxes: pixel.boxes,
        htmlDiff,
        seoDiff,
        liveScreenshot: liveCapture.dataUrl,
        targetScreenshot: targetFull.dataUrl,
        diffOverlayDataUrl: pixel.overlayDataUrl,
        viewport: { width: window.innerWidth, height: window.innerHeight },
      };

      setWebDiffResult(diffResult);
      await pushHistory({
        id: diffResult.id,
        kind: "web-diff",
        url: diffResult.liveUrl,
        title: `Web Diff vs ${new URL(diffResult.targetUrl).hostname}`,
        timestamp: diffResult.timestamp,
        score: Math.max(0, Math.round(100 - diffResult.overallMismatchPercent)),
        issueCount: diffResult.boxes.length,
        summary: `${diffResult.overallMismatchPercent}% visual mismatch (${diffResult.boxes.length} regions)`,
      });
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  const loadFigmaFrames = async () => {
    const { fileKey, nodeId } = extractFigmaUrlParts(figmaUrl);
    if (!fileKey) {
      setStatusNotice("Invalid Figma URL or file key.");
      return;
    }
    if (!figmaToken.trim()) {
      setStatusNotice("Enter your Figma Personal Access Token (Settings in Figma tab).");
      return;
    }
    setBusyMsg("Fetching Figma file pages & frames...");
    try {
      await persistSettings({
        ...settings,
        figmaToken: figmaToken.trim(),
        lastFigmaUrl: figmaUrl.trim(),
      });
      const res = await sendRuntimeMessage<{
        ok: boolean;
        error?: string;
        meta?: { fileName: string; pages: FigmaPageInfo[] };
      }>({
        type: "AUDITIT_FIGMA_FILE_META",
        fileKey,
        token: figmaToken.trim(),
      });
      if (!res?.ok || !res.meta) {
        throw new Error(res?.error || "Could not load Figma file.");
      }
      setFigmaFileKey(fileKey);
      setFigmaPages(res.meta.pages);

      const firstPage = res.meta.pages[0];
      if (firstPage) {
        setSelectedPageId(firstPage.id);
        const matchingPage = nodeId
          ? res.meta.pages.find((p) => p.frames.some((f) => f.id === nodeId))
          : undefined;
        if (matchingPage) {
          setSelectedPageId(matchingPage.id);
          setSelectedFrameId(nodeId!);
        } else if (firstPage.frames[0]) {
          setSelectedFrameId(firstPage.frames[0].id);
        }
      }
      setStatusNotice(`Loaded "${res.meta.fileName}" (${res.meta.pages.length} page(s)).`);
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  const compareSelectedFigmaFrame = async () => {
    if (!figmaFileKey || !selectedFrameId || !figmaToken.trim()) {
      setStatusNotice("Select a Figma frame first.");
      return;
    }
    setBusyMsg("Rendering Figma frame & comparing against live DOM...");
    try {
      const res = await sendRuntimeMessage<{
        ok: boolean;
        error?: string;
        frame?: { document: unknown; imageDataUrl: string };
      }>({
        type: "AUDITIT_FIGMA_FRAME_DATA",
        fileKey: figmaFileKey,
        nodeId: selectedFrameId,
        token: figmaToken.trim(),
        scale: 2,
      });

      if (!res?.ok || !res.frame) {
        throw new Error(res?.error || "Could not fetch Figma frame details.");
      }

      setFigmaImageUrl(res.frame.imageDataUrl);
      const { rootBox, nodes } = flattenFigmaTree(res.frame.document);
      const domNodes = collectLiveDomSpecNodes(document);
      const mismatches = compareFigmaNodesToDom(nodes, rootBox, domNodes, window.innerWidth);
      setFigmaIssues(mismatches);

      // Optional AI visual triage alongside local diff
      if (settings.aiEnabled && settings.providers.some((p) => p.enabled)) {
        try {
          const snap = await captureViewportSnapshotBase64();
          const figmaB64 = res.frame.imageDataUrl.split(",")[1] ?? "";
          if (snap.base64Data && figmaB64) {
            const aiRes = await sendRuntimeMessage<AIResponse>({
              type: "AUDITIT_AI_REQUEST",
              request: {
                task: "visual_triage",
                systemPrompt:
                  "Compare Image 1 (Figma design) vs Image 2 (Live webpage). Return concise JSON: { summary: string, topMismatches: string[] }.",
                userPrompt: `Live URL: ${location.href}\nAutomated property mismatches found: ${mismatches.length}`,
                images: [
                  { mimeType: "image/png", base64Data: figmaB64 },
                  { mimeType: "image/png", base64Data: snap.base64Data },
                ],
                jsonMode: true,
                maxTokens: 500,
              },
            });
            if (aiRes?.ok) {
              const parsed = aiRes.json as { summary?: string };
              if (parsed?.summary) setStatusNotice(`AI Visual Triage: ${parsed.summary}`);
            }
            await refreshSettingsFromBackground();
          }
        } catch {
          // ignore optional AI failure
        }
      }

      await pushHistory({
        id: `fig_${Date.now()}`,
        kind: "figma-diff",
        url: location.href,
        title: `Figma Diff — ${selectedFrameId}`,
        timestamp: Date.now(),
        score: Math.max(0, 100 - mismatches.length * 4),
        issueCount: mismatches.length,
        summary: `${mismatches.length} design-vs-DOM mismatch(es)`,
      });
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyMsg(null);
    }
  };

  if (!visible) return null;

  const activeIssues: AuditIssue[] = auditSummary?.issues ?? [];
  const selectedPage = figmaPages.find((p) => p.id === selectedPageId);

  return (
    <div className={`auditit-shell ${settings.theme}`}>
      {/* Page Overlays */}
      {tab === "audits" && (
        <IssuePinsOverlay
          issues={activeIssues}
          selectedId={selectedIssueId}
          onSelect={(issue) => {
            setSelectedIssueId(issue.id);
            if (issue.rect) {
              window.scrollTo({ top: Math.max(0, issue.rect.y - 120), behavior: "smooth" });
            }
          }}
        />
      )}

      {tab === "web-diff" && webDiffResult && (
        <WebDiffOverlay
          boxes={webDiffResult.boxes}
          selectedId={selectedDiffBoxId}
          onSelect={(box) => {
            setSelectedDiffBoxId(box.id);
            window.scrollTo({ top: Math.max(0, box.y - 120), behavior: "smooth" });
          }}
        />
      )}

      {tab === "figma" && (
        <FigmaStageOverlay
          mode={figmaMode}
          imageDataUrl={figmaImageUrl}
          wipePercent={wipePercent}
          opacityPercent={opacityPercent}
          offsetX={figmaOffset.x}
          offsetY={figmaOffset.y}
          issues={figmaIssues}
          selectedIssueId={selectedFigmaIssueId}
          onSelectIssue={(item) => {
            setSelectedFigmaIssueId(item.id);
            if (item.rect) {
              window.scrollTo({ top: Math.max(0, item.rect.y - 120), behavior: "smooth" });
            }
          }}
          inspectedDom={inspectedDom}
        />
      )}

      {/* Main Draggable Floating Panel */}
      <div
        className="auditit-panel"
        style={{ right: panelPos.right, top: panelPos.top }}
      >
        <div
          className="auditit-header"
          onMouseDown={(e) => {
            dragRef.current = {
              startX: e.clientX,
              startY: e.clientY,
              origRight: panelPos.right,
              origTop: panelPos.top,
            };
            const onMove = (ev: MouseEvent) => {
              if (!dragRef.current) return;
              const dx = ev.clientX - dragRef.current.startX;
              const dy = ev.clientY - dragRef.current.startY;
              setPanelPos({
                right: Math.max(8, dragRef.current.origRight - dx),
                top: Math.max(8, dragRef.current.origTop + dy),
              });
            };
            const onUp = () => {
              dragRef.current = null;
              window.removeEventListener("mousemove", onMove);
              window.removeEventListener("mouseup", onUp);
            };
            window.addEventListener("mousemove", onMove);
            window.addEventListener("mouseup", onUp);
          }}
        >
          <div className="auditit-brand">
            <Sparkles size={16} color="#38bdf8" />
            <span>Auditit</span>
            <span className="auditit-badge">FREE • UNLIMITED</span>
          </div>
          <div className="auditit-row" style={{ gap: 4 }}>
            <button
              type="button"
              className="auditit-btn icon"
              title="Capture Full-Page PNG"
              onClick={() => void handleScreenshotViewport()}
            >
              <Camera size={13} />
            </button>
            <button
              type="button"
              className="auditit-btn icon"
              title="Toggle Theme"
              onClick={() =>
                void persistSettings({
                  ...settings,
                  theme: settings.theme === "dark" ? "light" : "dark",
                })
              }
            >
              {settings.theme === "dark" ? <Sun size={13} /> : <Moon size={13} />}
            </button>
            <button type="button" className="auditit-btn icon" onClick={onClose}>
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="auditit-tabs">
          <button
            type="button"
            className={`auditit-tab ${tab === "audits" ? "active" : ""}`}
            onClick={() => setTab("audits")}
          >
            <Accessibility size={13} /> Audits
          </button>
          <button
            type="button"
            className={`auditit-tab ${tab === "web-diff" ? "active" : ""}`}
            onClick={() => setTab("web-diff")}
          >
            <GitCompare size={13} /> Web Diff
          </button>
          <button
            type="button"
            className={`auditit-tab ${tab === "figma" ? "active" : ""}`}
            onClick={() => setTab("figma")}
          >
            <Figma size={13} /> Figma
          </button>
          <button
            type="button"
            className={`auditit-tab ${tab === "ai" ? "active" : ""}`}
            onClick={() => setTab("ai")}
          >
            <Bot size={13} /> AI Failover
          </button>
          <button
            type="button"
            className={`auditit-tab ${tab === "history" ? "active" : ""}`}
            onClick={() => setTab("history")}
          >
            <History size={13} /> History
          </button>
        </div>

        <div className="auditit-body">
          {busyMsg && (
            <div
              className="auditit-card"
              style={{ borderColor: "var(--accent)", color: "var(--accent)" }}
            >
              <strong>Working:</strong> {busyMsg}
            </div>
          )}

          {statusNotice && (
            <div className="auditit-card" style={{ fontSize: 12 }}>
              {statusNotice}
            </div>
          )}

          {/* AUDITS TAB */}
          {tab === "audits" && (
            <>
              <div className="auditit-card">
                <div className="auditit-grid-3">
                  <button
                    type="button"
                    className="auditit-btn primary"
                    disabled={Boolean(busyMsg)}
                    onClick={() => void runAudit("accessibility")}
                  >
                    <Accessibility size={13} /> A11y
                  </button>
                  <button
                    type="button"
                    className="auditit-btn"
                    disabled={Boolean(busyMsg)}
                    onClick={() => void runAudit("usability")}
                  >
                    <Layers size={13} /> UX
                  </button>
                  <button
                    type="button"
                    className="auditit-btn"
                    disabled={Boolean(busyMsg)}
                    onClick={() => void runAudit("copy")}
                  >
                    <Type size={13} /> Copy
                  </button>
                </div>

                <div className="auditit-between" style={{ fontSize: 11 }}>
                  <label className="auditit-row" style={{ cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={a11yDeep}
                      onChange={(e) => setA11yDeep(e.target.checked)}
                    />
                    <span>Deep A11y (Tab Focus Ring + Target Size)</span>
                  </label>
                  <span style={{ color: "var(--muted)" }}>
                    {settings.providers.filter((p) => p.enabled).length} AI key(s)
                  </span>
                </div>
              </div>

              {auditSummary && (
                <>
                  <div className="auditit-card">
                    <div className="auditit-between">
                      <div>
                        <span
                          className={`auditit-score-ring ${
                            auditSummary.score < 60
                              ? "bad"
                              : auditSummary.score < 85
                                ? "warn"
                                : ""
                          }`}
                        >
                          {auditSummary.score}/100
                        </span>
                        <div style={{ fontSize: 11, color: "var(--muted)" }}>
                          {auditSummary.totalIssues} issue(s) •{" "}
                          {auditSummary.usedAI
                            ? `AI: ${auditSummary.usedAI.profileLabel} (${auditSummary.usedAI.model})${
                                auditSummary.usedAI.failoverCount > 0
                                  ? ` [${auditSummary.usedAI.failoverCount} failover]`
                                  : ""
                              }`
                            : "Local deterministic engine"}
                        </div>
                      </div>
                      <button
                        type="button"
                        className="auditit-btn"
                        onClick={() =>
                          void copyText(buildFixPrompt(auditSummary), "AI Fix Prompt")
                        }
                      >
                        <Copy size={12} /> Copy Fix Prompt
                      </button>
                    </div>

                    {auditSummary.aiSummary && (
                      <div style={{ fontSize: 12, color: "var(--muted)" }}>
                        {auditSummary.aiSummary}
                      </div>
                    )}

                    <div className="auditit-row" style={{ flexWrap: "wrap", gap: 6 }}>
                      <button
                        type="button"
                        className="auditit-btn"
                        onClick={() => void exportAuditToXlsx(auditSummary)}
                      >
                        <FileSpreadsheet size={12} /> Excel (.xlsx)
                      </button>
                      <button
                        type="button"
                        className="auditit-btn"
                        onClick={() => openPrintableHtmlReport(auditSummary)}
                      >
                        <FileText size={12} /> Print / PDF
                      </button>
                      <button
                        type="button"
                        className="auditit-btn"
                        onClick={() => void exportAuditToMarkdown(auditSummary)}
                      >
                        <Download size={12} /> Markdown
                      </button>
                      <button
                        type="button"
                        className="auditit-btn"
                        onClick={() => void exportAuditToJson(auditSummary)}
                      >
                        <Download size={12} /> JSON
                      </button>
                    </div>
                  </div>

                  {auditSummary.issues.map((issue) => (
                    <div
                      key={issue.id}
                      className={`auditit-issue-item ${
                        selectedIssueId === issue.id ? "selected" : ""
                      }`}
                      onClick={() => {
                        setSelectedIssueId(issue.id);
                        if (issue.rect) {
                          window.scrollTo({
                            top: Math.max(0, issue.rect.y - 120),
                            behavior: "smooth",
                          });
                        }
                      }}
                    >
                      <div className="auditit-between">
                        <strong>
                          #{issue.number} {issue.title}
                        </strong>
                        <span className={`auditit-sev sev-${issue.severity}`}>
                          {issue.severity}
                        </span>
                      </div>
                      <div style={{ fontSize: 12, color: "var(--muted)" }}>
                        {issue.description}
                      </div>
                      {issue.selector && (
                        <div className="auditit-code">{issue.selector}</div>
                      )}
                      <div style={{ fontSize: 11, color: "var(--success)" }}>
                        Fix: {issue.fixHint}
                      </div>
                    </div>
                  ))}
                </>
              )}
            </>
          )}

          {/* WEB DIFF TAB */}
          {tab === "web-diff" && (
            <>
              <div className="auditit-card">
                <label className="auditit-label">
                  Compare Current Page Against URL
                  <input
                    className="auditit-input"
                    type="url"
                    placeholder="https://staging.yoursite.com/page"
                    value={webDiffUrl}
                    onChange={(e) => setWebDiffUrl(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="auditit-btn primary"
                  disabled={Boolean(busyMsg)}
                  onClick={() => void runWebDiff()}
                >
                  <GitCompare size={13} /> Run Visual + HTML + SEO Diff
                </button>
              </div>

              {webDiffResult && (
                <>
                  <div className="auditit-card">
                    <div className="auditit-between">
                      <div>
                        <strong>
                          {webDiffResult.overallMismatchPercent}% Visual Mismatch
                        </strong>
                        <div style={{ fontSize: 11, color: "var(--muted)" }}>
                          DOM Similarity: {Math.round(webDiffResult.similarityScore * 100)}% •{" "}
                          {webDiffResult.boxes.length} changed region(s)
                        </div>
                      </div>
                      <button
                        type="button"
                        className="auditit-btn"
                        onClick={() =>
                          void copyText(
                            buildWebDiffRevertPrompt(webDiffResult),
                            "Revert Prompt",
                          )
                        }
                      >
                        <Copy size={12} /> Revert Prompt
                      </button>
                    </div>

                    <div className="auditit-grid-3">
                      <button
                        type="button"
                        className={`auditit-btn ${webDiffSubTab === "visual" ? "primary" : ""}`}
                        onClick={() => setWebDiffSubTab("visual")}
                      >
                        Visual ({webDiffResult.boxes.length})
                      </button>
                      <button
                        type="button"
                        className={`auditit-btn ${webDiffSubTab === "seo" ? "primary" : ""}`}
                        onClick={() => setWebDiffSubTab("seo")}
                      >
                        SEO ({webDiffResult.seoDiff.filter((s) => s.changed).length})
                      </button>
                      <button
                        type="button"
                        className={`auditit-btn ${webDiffSubTab === "source" ? "primary" : ""}`}
                        onClick={() => setWebDiffSubTab("source")}
                      >
                        HTML Diff
                      </button>
                    </div>
                  </div>

                  {webDiffSubTab === "visual" && (
                    <>
                      <img
                        src={webDiffResult.diffOverlayDataUrl}
                        alt="Pixel Diff Heatmap"
                        style={{
                          width: "100%",
                          borderRadius: 8,
                          border: "1px solid var(--border)",
                        }}
                      />
                      {webDiffResult.boxes.map((b: PixelDiffBox) => (
                        <div
                          key={b.id}
                          className={`auditit-issue-item ${
                            selectedDiffBoxId === b.id ? "selected" : ""
                          }`}
                          onClick={() => {
                            setSelectedDiffBoxId(b.id);
                            window.scrollTo({
                              top: Math.max(0, b.y - 120),
                              behavior: "smooth",
                            });
                          }}
                        >
                          <div className="auditit-between">
                            <strong>
                              Region #{b.number} ({b.width}×{b.height}px)
                            </strong>
                            <span className={`auditit-sev sev-${b.severity}`}>
                              {Math.round(b.changeRatio * 100)}% delta
                            </span>
                          </div>
                          <div style={{ fontSize: 11, color: "var(--muted)" }}>
                            Position: x={b.x}, y={b.y} • {b.changedPixels} pixels changed
                          </div>
                          {b.aiExplanation && (
                            <div style={{ fontSize: 12 }}>{b.aiExplanation}</div>
                          )}
                        </div>
                      ))}
                    </>
                  )}

                  {webDiffSubTab === "seo" &&
                    webDiffResult.seoDiff.map((entry) => (
                      <div key={entry.field} className="auditit-card">
                        <div className="auditit-between">
                          <strong>{entry.field}</strong>
                          <span
                            className={`auditit-sev ${
                              entry.changed ? "sev-serious" : "sev-minor"
                            }`}
                          >
                            {entry.changed ? "Changed" : "Match"}
                          </span>
                        </div>
                        <div style={{ fontSize: 11 }}>
                          <strong>Live:</strong> {entry.liveValue || "(empty)"}
                        </div>
                        <div style={{ fontSize: 11, color: "var(--muted)" }}>
                          <strong>Target:</strong> {entry.targetValue || "(empty)"}
                        </div>
                      </div>
                    ))}

                  {webDiffSubTab === "source" && (
                    <div className="auditit-diff-pre">
                      {webDiffResult.htmlDiff
                        .filter((l) => l.type !== "context")
                        .slice(0, 220)
                        .map((line, i) => (
                          <div
                            key={i}
                            className={
                              line.type === "added"
                                ? "diff-line-add"
                                : "diff-line-rem"
                            }
                          >
                            {line.type === "added" ? "+ " : "- "}
                            {line.text}
                          </div>
                        ))}
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {/* FIGMA DIFF TAB */}
          {tab === "figma" && (
            <>
              <div className="auditit-card">
                <label className="auditit-label">
                  Figma Personal Access Token (Stored Locally)
                  <input
                    className="auditit-input"
                    type="password"
                    placeholder="figd_..."
                    value={figmaToken}
                    onChange={(e) => setFigmaToken(e.target.value)}
                  />
                </label>
                <label className="auditit-label">
                  Figma File / Frame URL
                  <input
                    className="auditit-input"
                    placeholder="https://www.figma.com/design/...?node-id=1-2"
                    value={figmaUrl}
                    onChange={(e) => setFigmaUrl(e.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="auditit-btn primary"
                  disabled={Boolean(busyMsg)}
                  onClick={() => void loadFigmaFrames()}
                >
                  <Figma size={13} /> Load Figma Frames
                </button>
              </div>

              {figmaPages.length > 0 && (
                <div className="auditit-card">
                  <div className="auditit-grid-2">
                    <label className="auditit-label">
                      Page
                      <select
                        className="auditit-select"
                        value={selectedPageId}
                        onChange={(e) => {
                          const pId = e.target.value;
                          setSelectedPageId(pId);
                          const pg = figmaPages.find((p) => p.id === pId);
                          if (pg?.frames[0]) setSelectedFrameId(pg.frames[0].id);
                        }}
                      >
                        {figmaPages.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="auditit-label">
                      Frame
                      <select
                        className="auditit-select"
                        value={selectedFrameId}
                        onChange={(e) => setSelectedFrameId(e.target.value)}
                      >
                        {(selectedPage?.frames ?? []).map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name} ({f.width}×{f.height})
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  <button
                    type="button"
                    className="auditit-btn primary"
                    disabled={Boolean(busyMsg)}
                    onClick={() => void compareSelectedFigmaFrame()}
                  >
                    Compare Design vs Live Page
                  </button>
                </div>
              )}

              {(figmaImageUrl || figmaIssues.length > 0) && (
                <>
                  <div className="auditit-card">
                    <div className="auditit-row" style={{ gap: 4 }}>
                      {(["issues", "inspect", "wipe", "opacity"] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          className={`auditit-btn ${figmaMode === m ? "primary" : ""}`}
                          style={{ flex: 1, textTransform: "capitalize" }}
                          onClick={() => setFigmaMode(m)}
                        >
                          {m}
                        </button>
                      ))}
                    </div>

                    {figmaMode === "wipe" && (
                      <label className="auditit-label">
                        Wipe Split: {wipePercent}% (Use Arrow Keys to nudge overlay: {figmaOffset.x}px, {figmaOffset.y}px)
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={wipePercent}
                          onChange={(e) => setWipePercent(Number(e.target.value))}
                        />
                      </label>
                    )}

                    {figmaMode === "opacity" && (
                      <label className="auditit-label">
                        Overlay Opacity: {opacityPercent}% (Arrow keys nudge: {figmaOffset.x}px, {figmaOffset.y}px)
                        <input
                          type="range"
                          min={5}
                          max={100}
                          value={opacityPercent}
                          onChange={(e) => setOpacityPercent(Number(e.target.value))}
                        />
                      </label>
                    )}

                    {figmaMode === "inspect" && (
                      <div style={{ fontSize: 11, color: "var(--muted)" }}>
                        Click any element on the webpage to inspect computed CSS
                        & CSS variables.
                      </div>
                    )}

                    {figmaIssues.length > 0 && (
                      <button
                        type="button"
                        className="auditit-btn"
                        onClick={() =>
                          void copyText(
                            buildFigmaFixPrompt(figmaIssues, figmaUrl),
                            "Figma Fix Prompt",
                          )
                        }
                      >
                        <Copy size={12} /> Copy Figma Fix Prompt ({figmaIssues.length})
                      </button>
                    )}
                  </div>

                  {figmaMode === "inspect" && inspectedDom && (
                    <div className="auditit-card">
                      <strong>{inspectedDom.selector}</strong>
                      <div style={{ fontSize: 11 }}>
                        Size: {inspectedDom.rect.width}×{inspectedDom.rect.height}px •
                        Font: {inspectedDom.fontFamily} {inspectedDom.fontSize} (w
                        {inspectedDom.fontWeight})
                      </div>
                      <div style={{ fontSize: 11 }}>
                        Color: {inspectedDom.color} • BG: {inspectedDom.backgroundColor} •
                        Radius: {inspectedDom.borderRadius}
                      </div>
                      {Object.keys(inspectedDom.cssVariables).length > 0 && (
                        <div className="auditit-code">
                          {Object.entries(inspectedDom.cssVariables)
                            .map(([k, v]) => `${k}: ${v}`)
                            .join(" | ")}
                        </div>
                      )}
                    </div>
                  )}

                  {figmaMode === "issues" &&
                    figmaIssues.map((item) => (
                      <div
                        key={item.id}
                        className={`auditit-issue-item ${
                          selectedFigmaIssueId === item.id ? "selected" : ""
                        }`}
                        onClick={() => {
                          setSelectedFigmaIssueId(item.id);
                          if (item.rect) {
                            window.scrollTo({
                              top: Math.max(0, item.rect.y - 120),
                              behavior: "smooth",
                            });
                          }
                        }}
                      >
                        <div className="auditit-between">
                          <strong>
                            #{item.number} {item.figmaNodeName} ({item.property})
                          </strong>
                          <span className={`auditit-sev sev-${item.severity}`}>
                            {item.kind}
                          </span>
                        </div>
                        <div style={{ fontSize: 11 }}>
                          Figma: <code>{item.expected}</code> → Live:{" "}
                          <code>{item.actual}</code>
                        </div>
                        <div style={{ fontSize: 11, color: "var(--success)" }}>
                          {item.fixHint}
                        </div>
                      </div>
                    ))}
                </>
              )}
            </>
          )}

          {/* AI FAILOVER SETTINGS TAB */}
          {tab === "ai" && (
            <ProvidersTab
              settings={settings}
              onSaveSettings={persistSettings}
              onClearCooldowns={handleClearCooldowns}
            />
          )}

          {/* HISTORY TAB */}
          {tab === "history" && (
            <>
              <div className="auditit-between">
                <strong>Saved Local Runs ({history.length})</strong>
                {history.length > 0 && (
                  <button
                    type="button"
                    className="auditit-btn danger"
                    onClick={() => {
                      void sendRuntimeMessage({ type: "AUDITIT_CLEAR_HISTORY" });
                      setHistory([]);
                    }}
                  >
                    Clear History
                  </button>
                )}
              </div>
              {history.length === 0 ? (
                <div className="auditit-card" style={{ color: "var(--muted)" }}>
                  No local audit history yet. Run any audit or diff to save results here.
                </div>
              ) : (
                history.map((item) => (
                  <div key={item.id} className="auditit-card">
                    <div className="auditit-between">
                      <strong>{item.title}</strong>
                      <span className="auditit-badge">{item.score}/100</span>
                    </div>
                    <div style={{ fontSize: 11, color: "var(--muted)" }}>
                      {item.url}
                    </div>
                    <div style={{ fontSize: 11 }}>
                      {item.summary} • {new Date(item.timestamp).toLocaleString()}
                    </div>
                  </div>
                ))
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
