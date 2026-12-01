export type ProviderPresetId =
  | "gemini"
  | "openai"
  | "anthropic"
  | "nvidia"
  | "openrouter"
  | "omniroute"
  | "freellmapi"
  | "groq"
  | "ollama"
  | "custom";

export type ProviderProtocol = "gemini" | "anthropic" | "openai-compatible";

export type AITaskKind =
  | "a11y_judge"
  | "usability_audit"
  | "copy_audit"
  | "region_explain"
  | "visual_triage"
  | "custom";

export interface AIProviderProfile {
  id: string;
  label: string;
  presetId: ProviderPresetId;
  protocol: ProviderProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
  enabled: boolean;
  priority: number;
  supportsVision: boolean;
  extraHeaders?: Record<string, string>;
  timeoutMs?: number;
  cooldownUntil?: number;
  lastError?: string;
  lastStatus?: number;
  lastUsedAt?: number;
}

export interface ProviderPreset {
  presetId: ProviderPresetId;
  name: string;
  protocol: ProviderProtocol;
  defaultBaseUrl: string;
  defaultModel: string;
  suggestedModels: string[];
  supportsVision: boolean;
  requiresApiKey: boolean;
  notes: string;
}

export interface AudititSettings {
  aiEnabled: boolean;
  failoverCooldownSeconds: number;
  providers: AIProviderProfile[];
  figmaToken: string;
  lastFigmaUrl: string;
  lastWebDiffUrl: string;
  theme: "dark" | "light";
}

export interface AIImageInput {
  mimeType: "image/png" | "image/jpeg" | "image/webp";
  base64Data: string;
}

export interface AIRequest {
  task: AITaskKind;
  systemPrompt: string;
  userPrompt: string;
  images?: AIImageInput[];
  jsonMode?: boolean;
  maxTokens?: number;
  temperature?: number;
}

export interface AIAttemptLog {
  profileId: string;
  label: string;
  model: string;
  ok: boolean;
  status?: number;
  reason?: string;
  durationMs: number;
}

export interface AIResponse {
  ok: boolean;
  text: string;
  json?: unknown;
  usedProfileId?: string;
  usedLabel?: string;
  usedModel?: string;
  attempts: AIAttemptLog[];
  error?: string;
}

export type AuditSeverity = "critical" | "serious" | "moderate" | "minor";
export type AuditCategory = "accessibility" | "usability" | "copy" | "figma" | "web-diff";

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AuditIssue {
  id: string;
  number: number;
  category: AuditCategory;
  severity: AuditSeverity;
  ruleId: string;
  title: string;
  description: string;
  selector?: string;
  elementText?: string;
  rect?: BoundingBox;
  wcagTags?: string[];
  expected?: string;
  actual?: string;
  fixHint: string;
  source: "local" | "axe" | "ai" | "figma" | "diff";
}

export interface AuditSummary {
  id: string;
  category: AuditCategory;
  url: string;
  title: string;
  timestamp: number;
  score: number;
  totalIssues: number;
  bySeverity: Record<AuditSeverity, number>;
  usedAI?: {
    profileLabel: string;
    model: string;
    failoverCount: number;
  };
  aiSummary?: string;
  metrics?: Record<string, string | number>;
  issues: AuditIssue[];
}

export interface WebSeoMeta {
  title: string;
  description: string;
  canonical: string;
  robots: string;
  lang: string;
  h1Count: number;
  h1Text: string;
  ogTitle: string;
  ogDescription: string;
  ogImage: string;
  twitterCard: string;
}

export interface PixelDiffBox {
  id: string;
  number: number;
  x: number;
  y: number;
  width: number;
  height: number;
  changedPixels: number;
  changeRatio: number;
  aiExplanation?: string;
  severity: AuditSeverity;
}

export interface HtmlDiffLine {
  type: "context" | "added" | "removed";
  lineNumberLeft?: number;
  lineNumberRight?: number;
  text: string;
}

export interface SeoDiffEntry {
  field: string;
  liveValue: string;
  targetValue: string;
  changed: boolean;
}

export interface WebDiffResult {
  id: string;
  liveUrl: string;
  targetUrl: string;
  timestamp: number;
  similarityScore: number;
  overallMismatchPercent: number;
  boxes: PixelDiffBox[];
  htmlDiff: HtmlDiffLine[];
  seoDiff: SeoDiffEntry[];
  liveScreenshot: string;
  targetScreenshot: string;
  diffOverlayDataUrl: string;
  viewport: { width: number; height: number };
}

export interface FigmaPageInfo {
  id: string;
  name: string;
  frames: FigmaFrameInfo[];
}

export interface FigmaFrameInfo {
  id: string;
  name: string;
  width: number;
  height: number;
}

export interface FigmaStyleNode {
  id: string;
  name: string;
  type: string;
  text?: string;
  box: BoundingBox;
  fills: string[];
  strokes: string[];
  strokeWeight?: number;
  cornerRadius?: number;
  opacity: number;
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  lineHeightPx?: number;
  letterSpacing?: number;
}

export interface FigmaCompareItem {
  id: string;
  number: number;
  kind: "color" | "typography" | "spacing" | "radius" | "size" | "content" | "missing";
  severity: AuditSeverity;
  figmaNodeName: string;
  domSelector?: string;
  property: string;
  expected: string;
  actual: string;
  rect?: BoundingBox;
  fixHint: string;
}

export interface DomElementInspect {
  selector: string;
  tag: string;
  text: string;
  rect: BoundingBox;
  color: string;
  backgroundColor: string;
  fontFamily: string;
  fontSize: string;
  fontWeight: string;
  lineHeight: string;
  borderRadius: string;
  padding: string;
  cssVariables: Record<string, string>;
}

export interface HistoryRecord {
  id: string;
  kind: "audit" | "web-diff" | "figma-diff";
  url: string;
  title: string;
  timestamp: number;
  score: number;
  issueCount: number;
  summary: string;
}

export type RuntimeMessage =
  | { type: "AUDITIT_PING" }
  | { type: "AUDITIT_TOGGLE_WIDGET" }
  | { type: "AUDITIT_GET_SETTINGS" }
  | { type: "AUDITIT_SAVE_SETTINGS"; settings: AudititSettings }
  | { type: "AUDITIT_AI_REQUEST"; request: AIRequest }
  | { type: "AUDITIT_AI_TEST_PROFILE"; profile: AIProviderProfile }
  | { type: "AUDITIT_CLEAR_COOLDOWNS" }
  | { type: "AUDITIT_CAPTURE_VISIBLE" }
  | { type: "AUDITIT_TAB_ZOOM_FOR_WIDTH"; targetWidth: number }
  | { type: "AUDITIT_TAB_ZOOM_RESTORE" }
  | { type: "AUDITIT_WEB_DIFF_CAPTURE"; targetUrl: string; viewportWidth: number }
  | { type: "AUDITIT_FIGMA_FILE_META"; fileKey: string; token: string }
  | { type: "AUDITIT_FIGMA_FRAME_DATA"; fileKey: string; nodeId: string; token: string; scale?: number }
  | { type: "AUDITIT_DOWNLOAD_FILE"; filename: string; dataUrl: string }
  | { type: "AUDITIT_GET_HISTORY" }
  | { type: "AUDITIT_SAVE_HISTORY"; record: HistoryRecord }
  | { type: "AUDITIT_CLEAR_HISTORY" };
