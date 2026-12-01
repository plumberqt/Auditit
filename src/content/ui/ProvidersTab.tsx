import React, { useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Eye,
  EyeOff,
  Plus,
  RefreshCw,
  Trash2,
  Zap,
} from "lucide-react";
import { createProfileFromPreset, PROVIDER_PRESETS } from "../../shared/presets.ts";
import type {
  AIProviderProfile,
  AudititSettings,
  ProviderPresetId,
} from "../../shared/types.ts";
import { sendRuntimeMessage } from "../utils/dom.ts";

interface ProvidersTabProps {
  settings: AudititSettings;
  onSaveSettings: (next: AudititSettings) => Promise<void>;
  onClearCooldowns: () => Promise<void>;
}

const PRESET_ORDER: ProviderPresetId[] = [
  "gemini",
  "openai",
  "anthropic",
  "nvidia",
  "openrouter",
  "omniroute",
  "freellmapi",
  "groq",
  "ollama",
  "custom",
];

export const ProvidersTab: React.FC<ProvidersTabProps> = ({
  settings,
  onSaveSettings,
  onClearCooldowns,
}) => {
  const [newPreset, setNewPreset] = useState<ProviderPresetId>("gemini");
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({});
  const [testResults, setTestResults] = useState<
    Record<string, { loading: boolean; ok?: boolean; text?: string }>
  >({});

  const addProvider = async () => {
    const profile = createProfileFromPreset(newPreset, {
      priority: settings.providers.length,
    });
    await onSaveSettings({
      ...settings,
      providers: [...settings.providers, profile],
    });
  };

  const updateProvider = async (
    id: string,
    patch: Partial<AIProviderProfile>,
  ) => {
    const providers = settings.providers.map((p) =>
      p.id === id ? { ...p, ...patch } : p,
    );
    await onSaveSettings({ ...settings, providers });
  };

  const removeProvider = async (id: string) => {
    const providers = settings.providers
      .filter((p) => p.id !== id)
      .map((p, idx) => ({ ...p, priority: idx }));
    await onSaveSettings({ ...settings, providers });
  };

  const moveProvider = async (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= settings.providers.length) return;
    const copy = settings.providers.slice();
    const [moved] = copy.splice(idx, 1);
    copy.splice(target, 0, moved);
    await onSaveSettings({
      ...settings,
      providers: copy.map((p, i) => ({ ...p, priority: i })),
    });
  };

  const testProfile = async (profile: AIProviderProfile) => {
    setTestResults((prev) => ({ ...prev, [profile.id]: { loading: true } }));
    try {
      const res = await sendRuntimeMessage<{
        ok: boolean;
        text?: string;
        error?: string;
        durationMs?: number;
      }>({
        type: "AUDITIT_AI_TEST_PROFILE",
        profile,
      });
      setTestResults((prev) => ({
        ...prev,
        [profile.id]: {
          loading: false,
          ok: res.ok,
          text: res.ok
            ? `OK (${res.durationMs ?? 0}ms): ${res.text}`
            : res.error || "Connection failed",
        },
      }));
    } catch (err) {
      setTestResults((prev) => ({
        ...prev,
        [profile.id]: {
          loading: false,
          ok: false,
          text: err instanceof Error ? err.message : String(err),
        },
      }));
    }
  };

  const now = Date.now();
  const hasCooldowns = settings.providers.some(
    (p) => p.cooldownUntil && p.cooldownUntil > now,
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div className="auditit-card">
        <div className="auditit-between">
          <div>
            <strong>Multi-Provider AI Auto-Failover</strong>
            <div style={{ fontSize: 11, color: "var(--muted)" }}>
              Runs Priority 1 → 2 → 3 automatically if rate limits (429), quota,
              or 5xx errors occur.
            </div>
          </div>
          <label className="auditit-row" style={{ cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={settings.aiEnabled}
              onChange={(e) =>
                void onSaveSettings({ ...settings, aiEnabled: e.target.checked })
              }
            />
            <span>AI On</span>
          </label>
        </div>

        <div className="auditit-grid-2">
          <label className="auditit-label">
            Cooldown on 429 (seconds)
            <input
              className="auditit-input"
              type="number"
              min={15}
              max={900}
              value={settings.failoverCooldownSeconds}
              onChange={(e) =>
                void onSaveSettings({
                  ...settings,
                  failoverCooldownSeconds: Math.max(15, Number(e.target.value) || 90),
                })
              }
            />
          </label>
          <div style={{ display: "flex", alignItems: "flex-end", gap: 6 }}>
            <button
              type="button"
              className="auditit-btn"
              style={{ width: "100%" }}
              disabled={!hasCooldowns}
              onClick={() => void onClearCooldowns()}
            >
              <RefreshCw size={13} /> Clear Cooldowns
            </button>
          </div>
        </div>
      </div>

      <div className="auditit-card">
        <div className="auditit-row">
          <select
            className="auditit-select"
            value={newPreset}
            onChange={(e) => setNewPreset(e.target.value as ProviderPresetId)}
          >
            {PRESET_ORDER.map((id) => (
              <option key={id} value={id}>
                {PROVIDER_PRESETS[id].name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="auditit-btn primary"
            style={{ whiteSpace: "nowrap" }}
            onClick={() => void addProvider()}
          >
            <Plus size={14} /> Add Provider
          </button>
        </div>
        <div style={{ fontSize: 11, color: "var(--muted)" }}>
          {PROVIDER_PRESETS[newPreset].notes}
        </div>
      </div>

      {settings.providers.length === 0 ? (
        <div className="auditit-card" style={{ color: "var(--muted)" }}>
          No AI providers configured yet. Local Accessibility (axe-core + APCA),
          Usability, Copy, Web Diff & Figma Diff work 100% offline. Add one or
          more keys above (e.g. Gemini + OpenRouter + NVIDIA NIM + OmniRoute) for
          AI insights & automatic failover.
        </div>
      ) : (
        settings.providers.map((p, idx) => {
          const preset = PROVIDER_PRESETS[p.presetId];
          const inCooldown = Boolean(p.cooldownUntil && p.cooldownUntil > now);
          const cooldownSec = inCooldown
            ? Math.ceil(((p.cooldownUntil ?? 0) - now) / 1000)
            : 0;
          const testState = testResults[p.id];
          const isKeyVisible = Boolean(revealedKeys[p.id]);

          return (
            <div key={p.id} className="auditit-card">
              <div className="auditit-between">
                <div className="auditit-row">
                  <span
                    className={`auditit-status-dot ${
                      !p.enabled ? "dot-off" : inCooldown ? "dot-cool" : "dot-ok"
                    }`}
                  />
                  <strong>
                    #{idx + 1} {p.label}
                  </strong>
                  <span style={{ fontSize: 10, color: "var(--muted)" }}>
                    ({p.protocol})
                  </span>
                </div>
                <div className="auditit-row" style={{ gap: 4 }}>
                  <button
                    type="button"
                    className="auditit-btn icon"
                    title="Move Up Priority"
                    disabled={idx === 0}
                    onClick={() => void moveProvider(idx, -1)}
                  >
                    <ArrowUp size={12} />
                  </button>
                  <button
                    type="button"
                    className="auditit-btn icon"
                    title="Move Down Priority"
                    disabled={idx === settings.providers.length - 1}
                    onClick={() => void moveProvider(idx, 1)}
                  >
                    <ArrowDown size={12} />
                  </button>
                  <button
                    type="button"
                    className="auditit-btn icon danger"
                    title="Delete Provider"
                    onClick={() => void removeProvider(p.id)}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>

              {inCooldown && (
                <div
                  style={{
                    fontSize: 11,
                    color: "var(--warn)",
                    background: "rgba(251,191,36,0.1)",
                    padding: "4px 8px",
                    borderRadius: 6,
                  }}
                >
                  Auto-skipped (cooldown {cooldownSec}s): {p.lastError}
                </div>
              )}

              <div className="auditit-grid-2">
                <label className="auditit-label">
                  Label
                  <input
                    className="auditit-input"
                    value={p.label}
                    onChange={(e) =>
                      void updateProvider(p.id, { label: e.target.value })
                    }
                  />
                </label>
                <label className="auditit-label">
                  Model ID
                  <input
                    className="auditit-input"
                    value={p.model}
                    list={`models_${p.id}`}
                    onChange={(e) =>
                      void updateProvider(p.id, { model: e.target.value })
                    }
                  />
                  <datalist id={`models_${p.id}`}>
                    {(preset?.suggestedModels ?? []).map((m) => (
                      <option key={m} value={m} />
                    ))}
                  </datalist>
                </label>
              </div>

              <label className="auditit-label">
                Base URL
                <input
                  className="auditit-input"
                  value={p.baseUrl}
                  onChange={(e) =>
                    void updateProvider(p.id, { baseUrl: e.target.value })
                  }
                />
              </label>

              <label className="auditit-label">
                API Key
                <div className="auditit-row" style={{ gap: 4 }}>
                  <input
                    className="auditit-input"
                    type={isKeyVisible ? "text" : "password"}
                    placeholder={
                      preset?.requiresApiKey
                        ? "Paste API key..."
                        : "Optional for local Ollama"
                    }
                    value={p.apiKey}
                    onChange={(e) =>
                      void updateProvider(p.id, { apiKey: e.target.value })
                    }
                  />
                  <button
                    type="button"
                    className="auditit-btn icon"
                    onClick={() =>
                      setRevealedKeys((prev) => ({
                        ...prev,
                        [p.id]: !prev[p.id],
                      }))
                    }
                  >
                    {isKeyVisible ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>
                </div>
              </label>

              <div className="auditit-between">
                <div className="auditit-row" style={{ gap: 12 }}>
                  <label className="auditit-row" style={{ fontSize: 11, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={p.enabled}
                      onChange={(e) =>
                        void updateProvider(p.id, { enabled: e.target.checked })
                      }
                    />
                    Enabled
                  </label>
                  <label className="auditit-row" style={{ fontSize: 11, cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      checked={p.supportsVision}
                      onChange={(e) =>
                        void updateProvider(p.id, {
                          supportsVision: e.target.checked,
                        })
                      }
                    />
                    Vision
                  </label>
                </div>

                <button
                  type="button"
                  className="auditit-btn"
                  disabled={testState?.loading}
                  onClick={() => void testProfile(p)}
                >
                  <Zap size={12} /> {testState?.loading ? "Testing..." : "Test Key"}
                </button>
              </div>

              {testState && !testState.loading && (
                <div
                  className="auditit-row"
                  style={{
                    fontSize: 11,
                    color: testState.ok ? "var(--success)" : "var(--danger)",
                  }}
                >
                  <CheckCircle2 size={13} />
                  <span>{testState.text}</span>
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
};
