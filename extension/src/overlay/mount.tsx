import { createRoot, type Root } from "react-dom/client";
import type { PageSnapshot } from "../content/extract";
import { Overlay } from "./Overlay";
import styles from "./overlay.css?inline";
import { pickForm } from "./pickForm";

let host: HTMLElement | null = null;
let root: Root | null = null;

function close() {
  root?.unmount();
  host?.remove();
  root = host = null;
}

/** Opens the overlay, or closes it if it is already open. */
export function toggleOverlay(snapshot: PageSnapshot, registry: Map<string, Element>) {
  if (host) return close();

  host = document.createElement("div");
  host.id = "morphweb-root";
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = styles;
  const container = document.createElement("div");
  shadow.append(style, container);
  document.documentElement.append(host);

  root = createRoot(container);
  root.render(
    <Overlay
      title={snapshot.title}
      fields={pickForm(snapshot.elements)}
      registry={registry}
      onClose={close}
    />,
  );
}
