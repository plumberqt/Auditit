import React from "react";
import type {
  AuditIssue,
  AuditSeverity,
  DomElementInspect,
  FigmaCompareItem,
  PixelDiffBox,
} from "../../shared/types.ts";

function severityPinColor(sev: AuditSeverity): string {
  if (sev === "critical") return "#e11d48";
  if (sev === "serious") return "#ea580c";
  if (sev === "moderate") return "#d97706";
  return "#0284c7";
}

export const IssuePinsOverlay: React.FC<{
  issues: AuditIssue[];
  selectedId: string | null;
  onSelect: (issue: AuditIssue) => void;
}> = ({ issues, selectedId, onSelect }) => {
  const withRects = issues.filter((i) => i.rect && i.rect.width > 0 && i.rect.height > 0);
  if (withRects.length === 0) return null;

  const selected = withRects.find((i) => i.id === selectedId);

  return (
    <div
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        width: 0,
        height: 0,
        pointerEvents: "none",
      }}
    >
      {selected?.rect && (
        <div
          className="auditit-highlight-box"
          style={{
            left: selected.rect.x,
            top: selected.rect.y,
            width: selected.rect.width,
            height: selected.rect.height,
          }}
        />
      )}
      {withRects.map((issue) => (
        <button
          key={issue.id}
          type="button"
          className="auditit-pin"
          title={`#${issue.number}: ${issue.title}`}
          onClick={() => onSelect(issue)}
          style={{
            pointerEvents: "auto",
            left: issue.rect!.x + issue.rect!.width,
            top: issue.rect!.y,
            background: severityPinColor(issue.severity),
            outline: issue.id === selectedId ? "3px solid #38bdf8" : "none",
          }}
        >
          {issue.number}
        </button>
      ))}
    </div>
  );
};

export const WebDiffOverlay: React.FC<{
  boxes: PixelDiffBox[];
  selectedId: string | null;
  onSelect: (box: PixelDiffBox) => void;
}> = ({ boxes, selectedId, onSelect }) => {
  if (boxes.length === 0) return null;
  return (
    <div style={{ position: "absolute", top: 0, left: 0, width: 0, height: 0, pointerEvents: "none" }}>
      {boxes.map((b) => (
        <div
          key={b.id}
          onClick={() => onSelect(b)}
          style={{
            position: "absolute",
            left: b.x,
            top: b.y,
            width: b.width,
            height: b.height,
            border: b.id === selectedId ? "2px solid #38bdf8" : "2px solid #f43f5e",
            background: b.id === selectedId ? "rgba(56,189,248,0.14)" : "rgba(244,63,94,0.12)",
            pointerEvents: "auto",
            cursor: "pointer",
            zIndex: 2147483641,
          }}
        >
          <span
            className="auditit-pin"
            style={{
              left: 0,
              top: 0,
              background: severityPinColor(b.severity),
            }}
          >
            {b.number}
          </span>
        </div>
      ))}
    </div>
  );
};

export const FigmaStageOverlay: React.FC<{
  mode: "issues" | "inspect" | "wipe" | "opacity";
  imageDataUrl: string | null;
  wipePercent: number;
  opacityPercent: number;
  offsetX: number;
  offsetY: number;
  issues: FigmaCompareItem[];
  selectedIssueId: string | null;
  onSelectIssue: (item: FigmaCompareItem) => void;
  inspectedDom: DomElementInspect | null;
}> = ({
  mode,
  imageDataUrl,
  wipePercent,
  opacityPercent,
  offsetX,
  offsetY,
  issues,
  selectedIssueId,
  onSelectIssue,
  inspectedDom,
}) => {
  return (
    <>
      {(mode === "wipe" || mode === "opacity") && imageDataUrl && (
        <div
          style={{
            position: "fixed",
            top: 0,
            left: 0,
            width: "100vw",
            height: "100vh",
            pointerEvents: "none",
            zIndex: 2147483640,
            overflow: "hidden",
          }}
        >
          <img
            src={imageDataUrl}
            alt="Figma Design Overlay"
            style={{
              position: "absolute",
              left: offsetX,
              top: offsetY - window.scrollY,
              width: "100vw",
              height: "auto",
              opacity: mode === "opacity" ? opacityPercent / 100 : 0.96,
              clipPath:
                mode === "wipe"
                  ? `inset(0 ${Math.max(0, 100 - wipePercent)}% 0 0)`
                  : undefined,
            }}
          />
          {mode === "wipe" && (
            <div
              style={{
                position: "fixed",
                top: 0,
                bottom: 0,
                left: `${wipePercent}vw`,
                width: 2,
                background: "#38bdf8",
                boxShadow: "0 0 10px rgba(56,189,248,0.8)",
              }}
            />
          )}
        </div>
      )}

      {mode === "issues" &&
        issues
          .filter((item) => item.rect)
          .map((item) => (
            <button
              key={item.id}
              type="button"
              className="auditit-pin"
              title={`#${item.number}: ${item.figmaNodeName} (${item.property})`}
              onClick={() => onSelectIssue(item)}
              style={{
                left: item.rect!.x,
                top: item.rect!.y,
                background: severityPinColor(item.severity),
                outline: item.id === selectedIssueId ? "3px solid #38bdf8" : "none",
              }}
            >
              {item.number}
            </button>
          ))}

      {mode === "inspect" && inspectedDom && (
        <div
          className="auditit-highlight-box"
          style={{
            left: inspectedDom.rect.x,
            top: inspectedDom.rect.y,
            width: inspectedDom.rect.width,
            height: inspectedDom.rect.height,
          }}
        />
      )}
    </>
  );
};
