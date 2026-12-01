import { executeWithFailover, callSingleProfile } from "./ai/gateway.ts";
import { fetchFigmaFilePages, fetchFigmaFrameBundle } from "./figma-client.ts";
import {
  captureTargetPageForWebDiff,
  captureVisibleTabSafe,
  restoreTabZoom,
  setTabZoomForWidth,
} from "./capture-controller.ts";
import {
  appendHistory,
  clearAllCooldowns,
  clearHistory,
  getHistory,
  getSettings,
  saveSettings,
  updateProviderHealth,
} from "../shared/storage.ts";
import type { RuntimeMessage } from "../shared/types.ts";

async function ensureContentInjectedAndToggle(tab: chrome.tabs.Tab): Promise<void> {
  if (!tab.id || !tab.url) return;
  if (!/^https?:\/\//i.test(tab.url)) {
    return;
  }

  try {
    await chrome.tabs.sendMessage(tab.id, { type: "AUDITIT_PING" });
    await chrome.tabs.sendMessage(tab.id, { type: "AUDITIT_TOGGLE_WIDGET" });
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"],
    });
    await chrome.tabs.sendMessage(tab.id, { type: "AUDITIT_TOGGLE_WIDGET" });
  }
}

chrome.action.onClicked.addListener((tab) => {
  void ensureContentInjectedAndToggle(tab);
});

chrome.runtime.onMessage.addListener((message: RuntimeMessage, sender, sendResponse) => {
  const handleAsync = async () => {
    switch (message.type) {
      case "AUDITIT_GET_SETTINGS": {
        return { ok: true, settings: await getSettings() };
      }

      case "AUDITIT_SAVE_SETTINGS": {
        const saved = await saveSettings(message.settings);
        return { ok: true, settings: saved };
      }

      case "AUDITIT_CLEAR_COOLDOWNS": {
        const settings = await clearAllCooldowns();
        return { ok: true, settings };
      }

      case "AUDITIT_AI_REQUEST": {
        const settings = await getSettings();
        return executeWithFailover(settings, message.request, {
          onProfileUpdates: updateProviderHealth,
        });
      }

      case "AUDITIT_AI_TEST_PROFILE": {
        const res = await callSingleProfile(message.profile, {
          task: "custom",
          systemPrompt: "You are a connectivity check assistant.",
          userPrompt: 'Reply strictly with the text: "Auditit OK"',
          maxTokens: 32,
          temperature: 0,
        });
        return res;
      }

      case "AUDITIT_CAPTURE_VISIBLE": {
        const windowId = sender.tab?.windowId ?? chrome.windows.WINDOW_ID_CURRENT;
        const dataUrl = await captureVisibleTabSafe(windowId);
        return { ok: true, dataUrl };
      }

      case "AUDITIT_TAB_ZOOM_FOR_WIDTH": {
        if (!sender.tab?.id) throw new Error("No sender tab ID.");
        const zoom = await setTabZoomForWidth(sender.tab.id, message.targetWidth);
        return { ok: true, zoom };
      }

      case "AUDITIT_TAB_ZOOM_RESTORE": {
        if (!sender.tab?.id) return { ok: true };
        await restoreTabZoom(sender.tab.id);
        return { ok: true };
      }

      case "AUDITIT_WEB_DIFF_CAPTURE": {
        if (!sender.tab) throw new Error("No sender tab for Web Diff.");
        const bundle = await captureTargetPageForWebDiff(
          sender.tab,
          message.targetUrl,
          message.viewportWidth,
        );
        return { ok: true, bundle };
      }

      case "AUDITIT_FIGMA_FILE_META": {
        const meta = await fetchFigmaFilePages(message.fileKey, message.token);
        return { ok: true, meta };
      }

      case "AUDITIT_FIGMA_FRAME_DATA": {
        const frame = await fetchFigmaFrameBundle(
          message.fileKey,
          message.nodeId,
          message.token,
          message.scale ?? 2,
        );
        return { ok: true, frame };
      }

      case "AUDITIT_DOWNLOAD_FILE": {
        const downloadId = await chrome.downloads.download({
          url: message.dataUrl,
          filename: message.filename,
          saveAs: false,
        });
        return { ok: true, downloadId };
      }

      case "AUDITIT_GET_HISTORY": {
        return { ok: true, history: await getHistory() };
      }

      case "AUDITIT_SAVE_HISTORY": {
        const history = await appendHistory(message.record);
        return { ok: true, history };
      }

      case "AUDITIT_CLEAR_HISTORY": {
        await clearHistory();
        return { ok: true, history: [] };
      }

      default:
        return { ok: false, error: "Unknown message type." };
    }
  };

  handleAsync()
    .then((res) => sendResponse(res))
    .catch((err) => {
      sendResponse({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    });

  return true;
});
