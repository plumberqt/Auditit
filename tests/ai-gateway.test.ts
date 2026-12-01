import { describe, expect, it } from "vitest";
import { createProfileFromPreset, DEFAULT_SETTINGS } from "../src/shared/presets.ts";
import { executeWithFailover, extractJsonFromText } from "../src/background/ai/gateway.ts";
import type { AIProviderProfile, AudititSettings } from "../src/shared/types.ts";

function makeJsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("AI Multi-Provider Gateway & Auto-Failover", () => {
  it("extracts JSON from fenced markdown and raw payloads", () => {
    expect(extractJsonFromText('```json\n{"ok":true,"count":3}\n```')).toEqual({
      ok: true,
      count: 3,
    });
    expect(extractJsonFromText('Here is output: {"score":92}')).toEqual({ score: 92 });
  });

  it("automatically fails over from rate-limited Gemini (429) to OpenRouter and applies cooldown", async () => {
    const gemini = createProfileFromPreset("gemini", {
      id: "p1",
      apiKey: "gem_key",
      priority: 0,
    });
    const openrouter = createProfileFromPreset("openrouter", {
      id: "p2",
      apiKey: "or_key",
      priority: 1,
    });

    const settings: AudititSettings = {
      ...DEFAULT_SETTINGS,
      providers: [gemini, openrouter],
    };

    const calls: string[] = [];
    let savedUpdates = new Map<string, Partial<AIProviderProfile>>();

    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("generativelanguage.googleapis.com")) {
        return makeJsonResponse(
          { error: { message: "Resource exhausted" } },
          429,
          { "retry-after": "120" },
        );
      }
      return makeJsonResponse({
        choices: [{ message: { content: '{"summary":"OpenRouter succeeded"}' } }],
      });
    };

    const res = await executeWithFailover(
      settings,
      {
        task: "copy_audit",
        systemPrompt: "sys",
        userPrompt: "audit",
        jsonMode: true,
      },
      {
        fetchFn: fakeFetch,
        nowFn: () => 1_000_000,
        onProfileUpdates: async (u) => {
          savedUpdates = u;
        },
      },
    );

    expect(res.ok).toBe(true);
    expect(res.usedProfileId).toBe("p2");
    expect(res.usedLabel).toBe("OpenRouter");
    expect(res.json).toEqual({ summary: "OpenRouter succeeded" });
    expect(res.attempts).toHaveLength(2);
    expect(calls[0]).toContain("generativelanguage.googleapis.com");
    expect(calls[1]).toContain("openrouter.ai");
    expect(savedUpdates.get("p1")?.cooldownUntil).toBe(1_120_000);
    expect(savedUpdates.get("p2")?.cooldownUntil).toBeUndefined();
  });

  it("skips non-vision providers when screenshots are attached and fails over across Anthropic & NVIDIA", async () => {
    const freellm = createProfileFromPreset("freellmapi", {
      id: "p_novision",
      apiKey: "free_key",
      supportsVision: false,
      priority: 0,
    });
    const anthropic = createProfileFromPreset("anthropic", {
      id: "p_claude",
      apiKey: "claude_key",
      supportsVision: true,
      priority: 1,
    });
    const nvidia = createProfileFromPreset("nvidia", {
      id: "p_nv",
      apiKey: "nv_key",
      supportsVision: true,
      priority: 2,
    });

    const settings: AudititSettings = {
      ...DEFAULT_SETTINGS,
      providers: [freellm, anthropic, nvidia],
    };

    const seenUrls: string[] = [];
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.includes("anthropic.com")) {
        return makeJsonResponse({ error: { message: "Overloaded" } }, 503);
      }
      return makeJsonResponse({
        choices: [{ message: { content: "NVIDIA vision analysis ready" } }],
      });
    };

    const res = await executeWithFailover(
      settings,
      {
        task: "visual_triage",
        systemPrompt: "compare",
        userPrompt: "diff",
        images: [{ mimeType: "image/png", base64Data: "AAAA" }],
      },
      { fetchFn: fakeFetch },
    );

    expect(res.ok).toBe(true);
    expect(res.usedProfileId).toBe("p_nv");
    expect(seenUrls.some((u) => u.includes("apifreellm"))).toBe(false);
    expect(seenUrls).toHaveLength(2);
  });

  it("retries without response_format when an OpenAI-compatible proxy rejects json_object", async () => {
    const omni = createProfileFromPreset("omniroute", {
      id: "p_omni",
      apiKey: "omni_key",
      baseUrl: "http://localhost:20128/v1",
      priority: 0,
    });

    let callCount = 0;
    const fakeFetch: typeof fetch = async (_input, init) => {
      callCount++;
      const parsed = JSON.parse(String(init?.body ?? "{}"));
      if (callCount === 1) {
        expect(parsed.response_format).toEqual({ type: "json_object" });
        return makeJsonResponse(
          { error: { message: "Unsupported parameter: response_format" } },
          400,
        );
      }
      expect(parsed.response_format).toBeUndefined();
      return makeJsonResponse({
        choices: [{ message: { content: '{"summary":"Retried cleanly"}' } }],
      });
    };

    const res = await executeWithFailover(
      { ...DEFAULT_SETTINGS, providers: [omni] },
      {
        task: "usability_audit",
        systemPrompt: "sys",
        userPrompt: "usr",
        jsonMode: true,
      },
      { fetchFn: fakeFetch },
    );

    expect(res.ok).toBe(true);
    expect(callCount).toBe(2);
    expect(res.json).toEqual({ summary: "Retried cleanly" });
  });
});
