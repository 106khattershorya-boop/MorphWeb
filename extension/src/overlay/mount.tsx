import { useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { PageSnapshot } from "../content/extract";
import { buildPageModel, type PageModel } from "../content/pageModel";
import { buildDefaultPlan, hasUsefulBlocks, type LayoutPlan } from "../redesign/plan";
import { Redesign } from "../redesign/Redesign";
import redesignStyles from "../redesign/redesign.css?inline";
import { Overlay } from "./Overlay";
import styles from "./overlay.css?inline";
import { pickForm } from "./pickForm";

let host: HTMLElement | null = null;
let root: Root | null = null;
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
  root = host = null;
  toggleVisibilityFn = null;
}

function createShadowHost(cssText: string) {
  host = document.createElement("div");
  host.id = "morphweb-root";
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = cssText;
  const container = document.createElement("div");
  shadow.append(style, container);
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

function RedesignShell({
  model,
  plan,
  registry,
}: {
  model: PageModel;
  plan: LayoutPlan;
  registry: Map<string, Element>;
}) {
  const [visible, setVisible] = useState(true);

  const handleToggle = (next: boolean) => {
    setVisible(next);
    notifyRedesignState(next);
  };

  toggleVisibilityFn = () => {
    setVisible((prev) => {
      const next = !prev;
      notifyRedesignState(next);
      return next;
    });
  };

  return (
    <Redesign
      model={model}
      plan={plan}
      registry={registry}
      visible={visible}
      onToggleVisible={handleToggle}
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
  if (!hasUsefulBlocks(model)) {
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

  const plan = buildDefaultPlan(model);
  const reactRoot = createShadowHost(redesignStyles);
  notifyRedesignState(true);
  reactRoot.render(<RedesignShell model={model} plan={plan} registry={registry} />);
}
