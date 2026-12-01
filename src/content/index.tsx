import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { RuntimeMessage } from "../shared/types.ts";
import { AUDITIT_ROOT_ID } from "./utils/dom.ts";
import { FloatingPanel } from "./ui/FloatingPanel.tsx";
import { AUDITIT_SHADOW_CSS } from "./ui/styles.ts";

declare global {
  interface Window {
    __AUDITIT_MOUNTED__?: boolean;
    __AUDITIT_SET_VISIBLE__?: (fn: (prev: boolean) => boolean) => void;
  }
}

const AudititApp: React.FC = () => {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    window.__AUDITIT_SET_VISIBLE__ = setVisible;
    return () => {
      delete window.__AUDITIT_SET_VISIBLE__;
    };
  }, []);

  return <FloatingPanel visible={visible} onClose={() => setVisible(false)} />;
};

function mountAudititRoot() {
  if (window.__AUDITIT_MOUNTED__) return;
  window.__AUDITIT_MOUNTED__ = true;

  let host = document.getElementById(AUDITIT_ROOT_ID);
  if (!host) {
    host = document.createElement("div");
    host.id = AUDITIT_ROOT_ID;
    document.documentElement.appendChild(host);
  }

  const shadow = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  const styleEl = document.createElement("style");
  styleEl.textContent = AUDITIT_SHADOW_CSS;
  shadow.appendChild(styleEl);

  const mountPoint = document.createElement("div");
  shadow.appendChild(mountPoint);

  createRoot(mountPoint).render(<AudititApp />);
}

chrome.runtime.onMessage.addListener((msg: RuntimeMessage, _sender, sendResponse) => {
  if (msg.type === "AUDITIT_PING") {
    sendResponse({ ok: true });
    return false;
  }
  if (msg.type === "AUDITIT_TOGGLE_WIDGET") {
    if (!window.__AUDITIT_MOUNTED__) {
      mountAudititRoot();
    } else if (window.__AUDITIT_SET_VISIBLE__) {
      window.__AUDITIT_SET_VISIBLE__((prev) => !prev);
    }
    sendResponse({ ok: true });
    return false;
  }
  return false;
});

mountAudititRoot();
