import { PROVIDER_PRESETS } from "../../shared/presets.ts";
import type {
  AIAttemptLog,
  AIProviderProfile,
  AIRequest,
  AIResponse,
  AudititSettings,
} from "../../shared/types.ts";

export interface GatewayDeps {
  fetchFn?: typeof fetch;
  nowFn?: () => number;
  onProfileUpdates?: (updates: Map<string, Partial<AIProviderProfile>>) => Promise<void>;
}

const FAILOVER_HTTP_STATUSES = new Set([401, 402, 403, 408, 409, 429]);

export function shouldFailoverStatus(status: number): boolean {
  return FAILOVER_HTTP_STATUSES.has(status) || status >= 500;
}

export function extractJsonFromText(rawText: string): unknown | undefined {
  const trimmed = rawText.trim();
  if (!trimmed) return undefined;

  try {
    return JSON.parse(trimmed);
  } catch {
    // Try fenced code block ```json ... ```
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (fenceMatch?.[1]) {
      try {
        return JSON.parse(fenceMatch[1].trim());
      } catch {
        // continue
      }
    }
    // Try extracting first top-level JSON object or array
    const objStart = trimmed.indexOf("{");
    const arrStart = trimmed.indexOf("[");
    const candidates: Array<[number, string]> = [];
    if (objStart >= 0) candidates.push([objStart, "}"]);
    if (arrStart >= 0) candidates.push([arrStart, "]"]);
    candidates.sort((a, b) => a[0] - b[0]);

    for (const [start, closeChar] of candidates) {
      const end = trimmed.lastIndexOf(closeChar);
      if (end > start) {
        try {
          return JSON.parse(trimmed.slice(start, end + 1));
        } catch {
          // continue
        }
      }
    }
    return undefined;
  }
}

function normalizeOpenAICompatibleUrl(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  return `${trimmed}/chat/completions`;
}

function computeCooldownMs(
  status: number | undefined,
  retryAfterHeader: string | null,
  defaultCooldownSeconds: number,
): number {
  if (retryAfterHeader) {
    const parsedSeconds = Number(retryAfterHeader);
    if (Number.isFinite(parsedSeconds) && parsedSeconds > 0) {
      return Math.min(parsedSeconds * 1000, 15 * 60_000);
    }
  }
  if (status === 401 || status === 402 || status === 403) {
    return 10 * 60_000;
  }
  if (status === 429) {
    return Math.max(15, defaultCooldownSeconds) * 1000;
  }
  return 30_000;
}

function parseProviderErrorMessage(status: number, bodyText: string): string {
  try {
    const parsed = JSON.parse(bodyText) as {
      error?: { message?: string } | string;
      message?: string;
    };
    if (typeof parsed.error === "string") return `HTTP ${status}: ${parsed.error}`;
    if (parsed.error?.message) return `HTTP ${status}: ${parsed.error.message}`;
    if (parsed.message) return `HTTP ${status}: ${parsed.message}`;
  } catch {
    // ignore JSON parse error
  }
  const snippet = bodyText.trim().slice(0, 180);
  return snippet ? `HTTP ${status}: ${snippet}` : `HTTP ${status}`;
}

async function callGemini(
  profile: AIProviderProfile,
  request: AIRequest,
  fetchFn: typeof fetch,
  signal: AbortSignal,
): Promise<{ ok: boolean; status: number; text: string; error?: string; retryAfter: string | null }> {
  const base = profile.baseUrl.trim().replace(/\/+$/, "");
  const model = encodeURIComponent(profile.model.trim());
  const key = encodeURIComponent(profile.apiKey.trim());
  const url = `${base}/models/${model}:generateContent?key=${key}`;

  const parts: Array<Record<string, unknown>> = [{ text: request.userPrompt }];
  for (const img of request.images ?? []) {
    parts.push({
      inlineData: {
        mimeType: img.mimeType,
        data: img.base64Data,
      },
    });
  }

  const body: Record<string, unknown> = {
    systemInstruction: {
      parts: [{ text: request.systemPrompt }],
    },
    contents: [
      {
        role: "user",
        parts,
      },
    ],
    generationConfig: {
      temperature: request.temperature ?? 0.2,
      maxOutputTokens: request.maxTokens ?? 2048,
      ...(request.jsonMode ? { responseMimeType: "application/json" } : {}),
    },
  };

  const res = await fetchFn(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(profile.extraHeaders ?? {}),
    },
    body: JSON.stringify(body),
    signal,
  });

  const retryAfter = res.headers.get("retry-after");
  const raw = await res.text();

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      text: "",
      error: parseProviderErrorMessage(res.status, raw),
      retryAfter,
    };
  }

  const data = JSON.parse(raw) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const text =
    data.candidates?.[0]?.content?.parts
      ?.map((p) => p.text ?? "")
      .join("")
      .trim() ?? "";

  if (!text) {
    return {
      ok: false,
      status: 502,
      text: "",
      error: "Gemini returned an empty response.",
      retryAfter,
    };
  }

  return { ok: true, status: res.status, text, retryAfter };
}

async function callAnthropic(
  profile: AIProviderProfile,
  request: AIRequest,
  fetchFn: typeof fetch,
  signal: AbortSignal,
): Promise<{ ok: boolean; status: number; text: string; error?: string; retryAfter: string | null }> {
  const base = profile.baseUrl.trim().replace(/\/+$/, "");
  const url = base.endsWith("/messages") ? base : `${base}/messages`;

  const content: Array<Record<string, unknown>> = [];
  for (const img of request.images ?? []) {
    content.push({
      type: "image",
      source: {
        type: "base64",
        media_type: img.mimeType,
        data: img.base64Data,
      },
    });
  }
  content.push({ type: "text", text: request.userPrompt });

  const res = await fetchFn(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": profile.apiKey.trim(),
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true",
      ...(profile.extraHeaders ?? {}),
    },
    body: JSON.stringify({
      model: profile.model.trim(),
      max_tokens: request.maxTokens ?? 2048,
      temperature: request.temperature ?? 0.2,
      system: request.systemPrompt,
      messages: [{ role: "user", content }],
    }),
    signal,
  });

  const retryAfter = res.headers.get("retry-after");
  const raw = await res.text();

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      text: "",
      error: parseProviderErrorMessage(res.status, raw),
      retryAfter,
    };
  }

  const data = JSON.parse(raw) as {
    content?: Array<{ type?: string; text?: string }>;
  };
  const text =
    data.content
      ?.filter((c) => c.type === "text")
      .map((c) => c.text ?? "")
      .join("")
      .trim() ?? "";

  if (!text) {
    return {
      ok: false,
      status: 502,
      text: "",
      error: "Anthropic returned an empty response.",
      retryAfter,
    };
  }

  return { ok: true, status: res.status, text, retryAfter };
}

async function callOpenAICompatible(
  profile: AIProviderProfile,
  request: AIRequest,
  fetchFn: typeof fetch,
  signal: AbortSignal,
  allowResponseFormat = true,
): Promise<{ ok: boolean; status: number; text: string; error?: string; retryAfter: string | null }> {
  const url = normalizeOpenAICompatibleUrl(profile.baseUrl);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(profile.extraHeaders ?? {}),
  };

  if (profile.apiKey.trim()) {
    headers.Authorization = `Bearer ${profile.apiKey.trim()}`;
  }
  if (profile.presetId === "openrouter") {
    headers["HTTP-Referer"] = "https://github.com/auditit/auditit";
    headers["X-Title"] = "Auditit Extension";
  }

  const userContent: string | Array<Record<string, unknown>> =
    request.images && request.images.length > 0
      ? [
          { type: "text", text: request.userPrompt },
          ...request.images.map((img) => ({
            type: "image_url",
            image_url: {
              url: `data:${img.mimeType};base64,${img.base64Data}`,
            },
          })),
        ]
      : request.userPrompt;

  const payload: Record<string, unknown> = {
    model: profile.model.trim(),
    temperature: request.temperature ?? 0.2,
    max_tokens: request.maxTokens ?? 2048,
    messages: [
      { role: "system", content: request.systemPrompt },
      { role: "user", content: userContent },
    ],
  };

  if (request.jsonMode && allowResponseFormat) {
    payload.response_format = { type: "json_object" };
  }

  const res = await fetchFn(url, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal,
  });

  const retryAfter = res.headers.get("retry-after");
  const raw = await res.text();

  // Some OpenAI-compatible gateways reject response_format: json_object with HTTP 400
  if (
    res.status === 400 &&
    allowResponseFormat &&
    request.jsonMode &&
    /response_format|json_object/i.test(raw)
  ) {
    return callOpenAICompatible(profile, request, fetchFn, signal, false);
  }

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      text: "",
      error: parseProviderErrorMessage(res.status, raw),
      retryAfter,
    };
  }

  const data = JSON.parse(raw) as {
    choices?: Array<{
      message?: {
        content?: string | Array<{ type?: string; text?: string }>;
      };
    }>;
  };
  const rawContent = data.choices?.[0]?.message?.content;
  const text = Array.isArray(rawContent)
    ? rawContent.map((part) => part.text ?? "").join("").trim()
    : (rawContent ?? "").trim();

  if (!text) {
    return {
      ok: false,
      status: 502,
      text: "",
      error: `${profile.label} returned an empty response.`,
      retryAfter,
    };
  }

  return { ok: true, status: res.status, text, retryAfter };
}

export async function callSingleProfile(
  profile: AIProviderProfile,
  request: AIRequest,
  fetchFn: typeof fetch = fetch,
): Promise<{
  ok: boolean;
  status?: number;
  text: string;
  error?: string;
  retryAfter: string | null;
  durationMs: number;
}> {
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeoutMs = profile.timeoutMs ?? 45_000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let result: {
      ok: boolean;
      status: number;
      text: string;
      error?: string;
      retryAfter: string | null;
    };

    if (profile.protocol === "gemini") {
      result = await callGemini(profile, request, fetchFn, controller.signal);
    } else if (profile.protocol === "anthropic") {
      result = await callAnthropic(profile, request, fetchFn, controller.signal);
    } else {
      result = await callOpenAICompatible(profile, request, fetchFn, controller.signal);
    }

    return {
      ...result,
      durationMs: Date.now() - startedAt,
    };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      status: isAbort ? 408 : 503,
      text: "",
      error: isAbort
        ? `Timed out after ${Math.round(timeoutMs / 1000)}s`
        : err instanceof Error
          ? err.message
          : String(err),
      retryAfter: null,
      durationMs: Date.now() - startedAt,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function executeWithFailover(
  settings: AudititSettings,
  request: AIRequest,
  deps: GatewayDeps = {},
): Promise<AIResponse> {
  const fetchFn = deps.fetchFn ?? fetch;
  const now = deps.nowFn ?? (() => Date.now());
  const currentNow = now();
  const needsVision = Boolean(request.images && request.images.length > 0);
  const attempts: AIAttemptLog[] = [];
  const profileUpdates = new Map<string, Partial<AIProviderProfile>>();

  if (!settings.aiEnabled) {
    return {
      ok: false,
      text: "",
      attempts,
      error: "AI enrichment is disabled in settings (running in local-only mode).",
    };
  }

  const ordered = settings.providers
    .slice()
    .sort((a, b) => a.priority - b.priority)
    .filter((p) => {
      if (!p.enabled) return false;
      const preset = PROVIDER_PRESETS[p.presetId];
      if (preset?.requiresApiKey && !p.apiKey.trim()) return false;
      if (needsVision && !p.supportsVision) return false;
      if (p.cooldownUntil && p.cooldownUntil > currentNow) return false;
      return true;
    });

  if (ordered.length === 0) {
    return {
      ok: false,
      text: "",
      attempts,
      error: needsVision
        ? "No active vision-capable AI provider available (all disabled, missing keys, or on cooldown)."
        : "No active AI provider available (all disabled, missing keys, or on cooldown).",
    };
  }

  for (const profile of ordered) {
    const res = await callSingleProfile(profile, request, fetchFn);
    attempts.push({
      profileId: profile.id,
      label: profile.label,
      model: profile.model,
      ok: res.ok,
      status: res.status,
      reason: res.error,
      durationMs: res.durationMs,
    });

    if (res.ok) {
      let parsedJson: unknown;
      if (request.jsonMode) {
        parsedJson = extractJsonFromText(res.text);
      }

      profileUpdates.set(profile.id, {
        cooldownUntil: undefined,
        lastError: undefined,
        lastStatus: res.status ?? 200,
        lastUsedAt: now(),
      });
      await deps.onProfileUpdates?.(profileUpdates);

      return {
        ok: true,
        text: res.text,
        json: parsedJson,
        usedProfileId: profile.id,
        usedLabel: profile.label,
        usedModel: profile.model,
        attempts,
      };
    }

    const status = res.status ?? 503;
    const cooldownMs = computeCooldownMs(
      status,
      res.retryAfter,
      settings.failoverCooldownSeconds,
    );

    profileUpdates.set(profile.id, {
      cooldownUntil: shouldFailoverStatus(status) ? now() + cooldownMs : undefined,
      lastError: res.error ?? `Failed with status ${status}`,
      lastStatus: status,
      lastUsedAt: now(),
    });
  }

  await deps.onProfileUpdates?.(profileUpdates);

  const lastReason = attempts[attempts.length - 1]?.reason ?? "All configured providers failed.";
  return {
    ok: false,
    text: "",
    attempts,
    error: `All ${attempts.length} provider attempt(s) failed. Last error: ${lastReason}`,
  };
}
