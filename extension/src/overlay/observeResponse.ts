export interface ObserveOptions {
  maxMs?: number;
  quietMs?: number;
}

const MAX_ITEMS = 5;
const MAX_CHARS = 200;
const IGNORED_SELECTOR = "#morphweb-root, script, style, noscript, [hidden], [aria-hidden='true']";

function isHiddenElement(el: Element): boolean {
  if (el.matches(IGNORED_SELECTOR)) return true;
  if (el.closest(IGNORED_SELECTOR)) return true;
  if (el instanceof HTMLElement) {
    if (el.hidden || el.style.display === "none" || el.style.visibility === "hidden") {
      return true;
    }
  }
  return false;
}

function extractVisibleText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent ?? "";
  }
  if (node.nodeType === Node.ELEMENT_NODE) {
    const el = node as Element;
    if (isHiddenElement(el)) return "";
    return Array.from(el.childNodes, extractVisibleText).join(" ");
  }
  return "";
}

function normalize(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_CHARS);
}

/**
 * Observes document.body for up to maxMs (default 3000ms), stopping early after
 * quietMs (default 800ms) with no changes. Returns a stop() cleanup function.
 */
export function observePageResponse(
  root: HTMLElement,
  onChange: (items: string[]) => void,
  options: ObserveOptions = {},
): () => void {
  const maxMs = options.maxMs ?? 3000;
  const quietMs = options.quietMs ?? 800;

  const items: string[] = [];
  const seen = new Set<string>();
  let stopped = false;
  let maxTimer: ReturnType<typeof setTimeout> | null = null;
  let quietTimer: ReturnType<typeof setTimeout> | null = null;

  const addText = (raw: string): boolean => {
    const text = normalize(raw);
    if (!text || seen.has(text) || items.length >= MAX_ITEMS) return false;
    seen.add(text);
    items.push(text);
    return true;
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    observer.disconnect();
    if (maxTimer) clearTimeout(maxTimer);
    if (quietTimer) clearTimeout(quietTimer);
  };

  const resetQuietTimer = () => {
    if (quietTimer) clearTimeout(quietTimer);
    quietTimer = setTimeout(stop, quietMs);
  };

  const observer = new MutationObserver((records) => {
    if (stopped) return;
    let added = false;

    for (const record of records) {
      if (record.type === "characterData") {
        const parent = record.target.parentElement;
        if (parent && isHiddenElement(parent)) continue;
        if (addText(record.target.textContent ?? "")) {
          added = true;
        }
      } else if (record.type === "childList") {
        for (const node of record.addedNodes) {
          if (node.nodeType === Node.TEXT_NODE) {
            const parent = node.parentElement;
            if (parent && isHiddenElement(parent)) continue;
            if (addText(node.textContent ?? "")) added = true;
          } else if (node.nodeType === Node.ELEMENT_NODE) {
            if (addText(extractVisibleText(node))) added = true;
          }
        }
      }
    }

    resetQuietTimer();
    if (added) {
      onChange([...items]);
    }
  });

  observer.observe(root, { childList: true, characterData: true, subtree: true });
  maxTimer = setTimeout(stop, maxMs);
  resetQuietTimer();

  return stop;
}
