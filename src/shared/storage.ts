import { DEFAULT_SETTINGS } from "./presets.ts";
import type { AIProviderProfile, AudititSettings, HistoryRecord } from "./types.ts";

const SETTINGS_KEY = "auditit_settings_v1";
const HISTORY_KEY = "auditit_history_v1";
const MAX_HISTORY_ITEMS = 100;

function hasChromeStorage(): boolean {
  return typeof chrome !== "undefined" && Boolean(chrome.storage?.local);
}

export async function getSettings(): Promise<AudititSettings> {
  if (!hasChromeStorage()) {
    return structuredClone(DEFAULT_SETTINGS);
  }
  const raw = await chrome.storage.local.get(SETTINGS_KEY);
  const stored = raw[SETTINGS_KEY] as Partial<AudititSettings> | undefined;
  if (!stored) {
    return structuredClone(DEFAULT_SETTINGS);
  }
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    providers: Array.isArray(stored.providers)
      ? stored.providers.slice().sort((a, b) => a.priority - b.priority)
      : [],
  };
}

export async function saveSettings(settings: AudititSettings): Promise<AudititSettings> {
  const normalized: AudititSettings = {
    ...DEFAULT_SETTINGS,
    ...settings,
    providers: settings.providers.map((p, idx) => ({
      ...p,
      priority: idx,
    })),
  };
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [SETTINGS_KEY]: normalized });
  }
  return normalized;
}

export async function updateProviderHealth(
  updates: Map<string, Partial<AIProviderProfile>>,
): Promise<void> {
  if (updates.size === 0) return;
  const settings = await getSettings();
  let changed = false;
  const nextProviders = settings.providers.map((p) => {
    const patch = updates.get(p.id);
    if (!patch) return p;
    changed = true;
    return { ...p, ...patch };
  });
  if (changed) {
    await saveSettings({ ...settings, providers: nextProviders });
  }
}

export async function clearAllCooldowns(): Promise<AudititSettings> {
  const settings = await getSettings();
  const cleared = settings.providers.map((p) => ({
    ...p,
    cooldownUntil: undefined,
    lastError: undefined,
    lastStatus: undefined,
  }));
  return saveSettings({ ...settings, providers: cleared });
}

export async function getHistory(): Promise<HistoryRecord[]> {
  if (!hasChromeStorage()) return [];
  const raw = await chrome.storage.local.get(HISTORY_KEY);
  const items = raw[HISTORY_KEY] as HistoryRecord[] | undefined;
  return Array.isArray(items) ? items : [];
}

export async function appendHistory(record: HistoryRecord): Promise<HistoryRecord[]> {
  const existing = await getHistory();
  const next = [record, ...existing.filter((item) => item.id !== record.id)].slice(
    0,
    MAX_HISTORY_ITEMS,
  );
  if (hasChromeStorage()) {
    await chrome.storage.local.set({ [HISTORY_KEY]: next });
  }
  return next;
}

export async function clearHistory(): Promise<void> {
  if (hasChromeStorage()) {
    await chrome.storage.local.remove(HISTORY_KEY);
  }
}
