import { useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { PageSnapshot } from "../content/extract";
import { buildPageModel, type PageModel } from "../content/pageModel";
import {
  buildDefaultPlan,
  hasUsefulBlocks,
  scorePageQuality,
  type LayoutPlan,
} from "../redesign/plan";
import { Redesign } from "../redesign/Redesign";
import redesignStyles from "../redesign/redesign.css?inline";
import { Overlay } from "./Overlay";
import styles from "./overlay.css?inline";
import { pickForm } from "./pickForm";

let host: HTMLElement | null = null;
let root: Root | null = null;
let styleEl: HTMLStyleElement | null = null;
let toggleVisibilityFn: (() => void) | null = null;

function notifyRedesignState(enabled: boolean) {
  try {
    chrome.runtime?.sendMessage?.({ type: "MORPHWEB_REDESIGN_STATE", enabled })?.catch?.(() => {});
  } catch {
    // Ignore when running outside an extension runtime (e.g. unit/e2e harness).
  }
}

function close() {
  root?.unmount();
  host?.remove();
  root = host = styleEl = null;
  toggleVisibilityFn = null;
}

function createShadowHost(cssText: string) {
  host = document.createElement("div");
  host.id = "morphweb-root";
  const shadow = host.attachShadow({ mode: "open" });
  styleEl = document.createElement("style");
  styleEl.textContent = cssText;
  const container = document.createElement("div");
  shadow.append(styleEl, container);
  document.documentElement.append(host);
  root = createRoot(container);
  return root;
}

/** Opens the form-only overlay, or closes it if it is already open. */
export function toggleOverlay(snapshot: PageSnapshot, registry: Map<string, Element>) {
  if (host) return close();

  const reactRoot = createShadowHost(styles);
  reactRoot.render(
    <Overlay
      title={snapshot.title}
      fields={pickForm(snapshot.elements)}
      registry={registry}
      onClose={close}
    />,
  );
}

function PageViewShell({
  model,
  plan,
  snapshot,
  registry,
  initialMode,
  fallbackNote,
}: {
  model: PageModel;
  plan: LayoutPlan;
  snapshot: PageSnapshot;
  registry: Map<string, Element>;
  initialMode: "redesign" | "form";
  fallbackNote?: string;
}) {
  const [mode, setMode] = useState<"redesign" | "form">(initialMode);
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    if (styleEl) {
      styleEl.textContent = mode === "redesign" ? redesignStyles : styles;
    }
  }, [mode]);

  const handleToggle = (next: boolean) => {
    setVisible(next);
    notifyRedesignState(mode === "redesign" && next);
  };

  toggleVisibilityFn = () => {
    setVisible((prev) => {
      const next = !prev;
      notifyRedesignState(mode === "redesign" && next);
      return next;
    });
  };

  if (mode === "form") {
    return (
      <Overlay
        title={snapshot.title}
        fields={pickForm(snapshot.elements)}
        registry={registry}
        fallbackNote={fallbackNote}
        onSwitchToFullPage={
          hasUsefulBlocks(model)
            ? () => {
                setMode("redesign");
                setVisible(true);
                notifyRedesignState(true);
              }
            : undefined
        }
        onClose={() => {
          notifyRedesignState(false);
          close();
        }}
      />
    );
  }

  return (
    <Redesign
      model={model}
      plan={plan}
      registry={registry}
      visible={visible}
      onToggleVisible={handleToggle}
      onSwitchToForm={() => {
        setMode("form");
        notifyRedesignState(false);
      }}
    />
  );
}

/** Opens the full-page redesign (or falls back to form-only overlay), or toggles it if open. */
export function togglePageView(doc: Document, snapshot: PageSnapshot) {
  if (host) {
    if (toggleVisibilityFn) {
      toggleVisibilityFn();
      return;
    }
    return close();
  }

  const { model, registry } = buildPageModel(doc);
  const useful = hasUsefulBlocks(model);
  const quality = scorePageQuality(model);
  console.log(`[MorphWeb] quality score: ${quality.score}, reasons: [${quality.reasons.join(", ")}]`);

  if (!useful) {
    const reactRoot = createShadowHost(styles);
    reactRoot.render(
      <Overlay
        title={snapshot.title}
        fields={pickForm(snapshot.elements)}
        registry={registry}
        onClose={close}
      />,
    );
    return;
  }

  const initialMode = quality.ok ? "redesign" : "form";
  const plan = buildDefaultPlan(model);
  const reactRoot = createShadowHost(initialMode === "redesign" ? redesignStyles : styles);
  notifyRedesignState(initialMode === "redesign");
  reactRoot.render(
    <PageViewShell
      model={model}
      plan={plan}
      snapshot={snapshot}
      registry={registry}
      initialMode={initialMode}
      fallbackNote={quality.ok ? undefined : quality.reason}
    />,
  );
}
