# Auditit — Free Multi-Provider AI Web & Design Audit Extension

**Auditit** is a 100% free, unlimited, standalone Manifest V3 Chrome extension for **Accessibility (WCAG 2.2 + APCA)**, **Usability/UX**, **Copy Readability**, **Live Web Diff**, and **Figma-to-DOM Design Diff**, powered by a **Universal Multi-Provider AI Gateway with Automatic Failover**.

No paid subscriptions, no credit limits, and no vendor lock-in — your API keys and audit data stay strictly inside local Chrome storage (`chrome.storage.local`).

---

## Why Auditit Helps (Key Value)

| Problem in Traditional Tools | How Auditit Solves It |
| :--- | :--- |
| Rate limits (`429`) or exhausted credits halt long audits | **Auto-Failover Chain:** Automatically switches across your configured keys (`Gemini → OpenRouter → NVIDIA NIM → Anthropic → OpenAI → Groq → OmniRoute → FreeLLMAPI → Ollama`) with smart cooldowns |
| Paid cloud credits required even for basic checks | **Offline-First Core:** `axe-core`, WCAG/APCA contrast, keyboard focus probes, UX/Copy heuristics, RGB pixel diff, HTML LCS diff, and Figma spec diff all work 100% locally without any AI key |
| Extension UI styles break host pages or fail on strict CSP sites | **Isolated Shadow DOM UI:** Self-contained bundle mounts inside an open Shadow Root (`all: initial`), keeping host styles intact and hiding itself during full-page captures |
| Generic bug lists slow down developer fixes | **Actionable Exports:** One-click **AI Fix Prompts**, **Revert Prompts**, **Figma Fix Prompts**, **Excel (`.xlsx`)**, **Printable HTML/PDF**, **Markdown**, and **JSON** exports |

---

## Architecture & How It Works

```mermaid
flowchart LR
    U["User Clicks Auditit Icon"] --> SW["MV3 Service Worker (src/background/index.ts)"]
    SW -->|"Inject / Toggle"| CS["Content Script Shadow DOM UI (src/content/index.tsx)"]

    CS --> AUD["Local Audit Engines"]
    AUD --> A11Y["Accessibility: axe-core + APCA + Focus Probe"]
    AUD --> UX["Usability: Fonts, Colors, Radii, Overflow, Headings"]
    AUD --> COPY["Copy: Flesch Score, Vague CTAs, Auth Consistency"]

    CS --> DIFF["Diff Engines"]
    DIFF --> WDIFF["Web Diff: Temp Tab Capture + Pixel BFS + HTML LCS + SEO"]
    DIFF --> FDIFF["Figma Diff: REST v1 + Anchor Calibration + Wipe/Opacity/Inspect"]

    CS -->|"AUDITIT_AI_REQUEST"| GW["AI Auto-Failover Gateway (src/background/ai/gateway.ts)"]
    GW --> P1["Priority 1: Gemini / OpenAI / Anthropic"]
    P1 -->|"429 / 402 / 5xx / Timeout"| CD["Apply Cooldown Timer"]
    CD --> P2["Priority 2: NVIDIA NIM / OpenRouter / OmniRoute"]
    P2 -->|"Next Fallback"| P3["Priority 3: Groq / FreeLLMAPI / Ollama"]
    GW -->|"Structured JSON / Summary"| CS

    CS --> EXP["Local Exporters (XLSX, PDF/HTML, MD, JSON, Prompts)"]
```

---

## Multi-Provider AI Auto-Failover Pipeline

When AI enrichment is enabled, Auditit never crashes if one key hits a rate limit or quota wall:

```mermaid
sequenceDiagram
    participant UI as Shadow DOM Panel
    participant SW as Service Worker Gateway
    participant P1 as Provider 1 (e.g. Gemini)
    participant P2 as Provider 2 (e.g. OpenRouter / NVIDIA)
    participant Store as chrome.storage.local

    UI->>SW: Send AIRequest (prompt + optional screenshot)
    SW->>SW: Filter enabled, non-cooldown, vision-capable profiles
    SW->>P1: Execute request (Priority 1)
    P1-->>SW: HTTP 429 Rate Limit (Retry-After: 90s)
    SW->>Store: Save cooldownUntil + lastError on Provider 1
    SW->>P2: Immediately failover to Priority 2
    P2-->>SW: HTTP 200 OK (Parsed JSON response)
    SW-->>UI: Return result + failover count badge
```

### Supported AI Providers Out of the Box

| Provider Preset | Protocol | Vision Support | Notes |
| :--- | :--- | :---: | :--- |
| **Google Gemini** | Native `gemini` | Yes | Fast `generateContent` + native `responseMimeType` JSON mode |
| **OpenAI** | `openai-compatible` | Yes | `gpt-4o-mini`, `gpt-4o`, `gpt-4.1` |
| **Anthropic Claude** | Native `anthropic` | Yes | Direct browser/extension Messages API |
| **NVIDIA NIM** | `openai-compatible` | Yes | `integrate.api.nvidia.com/v1` (Llama / Qwen / DeepSeek) |
| **OpenRouter** | `openai-compatible` | Yes | Free & paid multi-model routing via one key |
| **OmniRoute** | `openai-compatible` | Yes | Local/cloud multi-provider proxy |
| **FreeLLMAPI** | `openai-compatible` | Configurable | Auto-skipped for screenshot tasks if Vision is unchecked |
| **Groq** | `openai-compatible` | Yes | High-speed Llama inference |
| **Ollama (Local)** | `openai-compatible` | Yes | 100% offline local inference at `localhost:11434/v1` |
| **Custom Endpoint** | `openai-compatible` | Configurable | Any LiteLLM, vLLM, or custom `/v1/chat/completions` proxy |

---

## Feature Pipelines

### 1. Accessibility, Usability & Copy Audits
```mermaid
flowchart TD
    Start["Start Audit"] --> Mode{"Audit Mode"}
    Mode -->|Accessibility| Axe["Run bundled axe-core (WCAG 2.0/2.1/2.2)"]
    Axe --> Contrast["WCAG Ratio + APCA Lc + 3:1 Non-Text Contrast"]
    Contrast --> Deep{"Deep Mode Enabled?"}
    Deep -->|Yes| Probe["Live Tab Focus Ring + 24x24px Target Size Probe"]
    Deep -->|No| Enrich["Optional AI Visual Judge"]
    Probe --> Enrich

    Mode -->|Usability| DomUX["Fonts, Type Scale, Colors, Radii, Buttons, Overflow, Heading Skips"]
    DomUX --> Enrich

    Mode -->|Copy| CopyRules["Flesch Reading Ease, Long Sentences, Vague CTAs, Auth Terms"]
    CopyRules --> Enrich

    Enrich --> Pins["Render Numbered Page Pins + Score Card"]
    Pins --> Export["Copy Fix Prompt / Export XLSX, PDF, MD, JSON"]
```

### 2. Web Diff & Figma Design Diff
- **Web Diff:** Opens the comparison URL in a temporary tab synced to your viewport width, freezes animations/sticky bars, captures full-page screenshots, runs **RGB Euclidean distance + morphological dilation + BFS bounding-box clustering**, compares sanitized HTML lines with **Longest Common Subsequence (LCS)**, compares SEO meta tags, and checks **3-gram Jaccard similarity**.
- **Figma Diff (BYOK Figma PAT):** Connects directly to `https://api.figma.com/v1`, lists pages and frames, renders frame PNGs, calibrates layout scale/offset from matching text anchors, and lets you switch between **Issues**, **Inspect** (computed styles + CSS `--variables`), **Wipe**, and **Opacity** overlays (with Arrow-key nudging).

---

## Project Structure

```text
Auditit/
├── public/
│   ├── manifest.json                 # Chrome Extension Manifest V3
│   └── icons/                        # Generated PNG extension icons
├── scripts/
│   └── build.mjs                     # Dual Vite build (ESM worker + IIFE content)
├── src/
│   ├── shared/
│   │   ├── types.ts                  # Shared interfaces & Chrome runtime message types
│   │   ├── presets.ts                # Built-in AI provider presets & defaults
│   │   └── storage.ts                # Local persistence & provider cooldown updates
│   ├── background/
│   │   ├── index.ts                  # Service worker message router & tab injector
│   │   ├── ai/gateway.ts             # Multi-provider AI adapter & failover queue
│   │   ├── figma-client.ts           # Direct Figma REST v1 API client
│   │   └── capture-controller.ts     # Visible tab capture, zoom sync & temp-tab diff
│   └── content/
│       ├── index.tsx                 # Isolated Shadow DOM bootstrap
│       ├── audits/                   # a11y-runner, ux-linter, copy-linter
│       ├── capture/full-page.ts      # Scroll-and-stitch full-page canvas engine
│       ├── diff/                     # pixel-diff, dom-source-diff, figma-dom-diff
│       ├── export/reports.ts         # AI prompts, XLSX, PDF/HTML, MD, JSON exporters
│       └── ui/                       # FloatingPanel, ProvidersTab, Overlays, CSS
└── tests/
    ├── ai-gateway.test.ts            # Failover, cooldown, vision filtering & retry tests
    ├── diff-engines.test.ts          # Pixel BFS, HTML LCS, SEO & Figma diff tests
    └── linters.test.ts               # UX & Copy deterministic linter tests
```

---

## Setup, Test & Build

```bash
# 1. Install dependencies
npm install

# 2. Typecheck, test, and build dist/
npm run typecheck
npm test
npm run build
```

### Load in Google Chrome
1. Navigate to `chrome://extensions`.
2. Toggle **Developer mode** ON.
3. Click **Load unpacked** and select `Auditit/dist`.
4. Open any website, click the **Auditit** toolbar icon, and open **AI Failover** to add your API keys.
