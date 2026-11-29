export interface FieldInfo {
  id: string;
  tag: "input" | "select" | "textarea" | "button" | "a";
  type: string;
  label: string;
  required: boolean;
  disabled: boolean;
  readOnly: boolean;
  formId?: string;
  options?: string[];
}

export interface PageSnapshot {
  title: string;
  elements: FieldInfo[];
}

const SELECTOR = "input, select, textarea, button, a[href]";

// Text of a node without any form controls inside it (their text can hold user data).
function textOf(node: Element | null | undefined): string {
  if (!node) return "";
  const copy = node.cloneNode(true) as Element;
  copy.querySelectorAll("select, textarea").forEach((c) => c.remove());
  return (copy.textContent ?? "").replace(/\s+/g, " ").trim();
}

function labelFor(el: Element): string {
  const labelledBy = (el.getAttribute("aria-labelledby") ?? "")
    .split(/\s+/)
    .map((id) => textOf(id ? el.ownerDocument.getElementById(id) : null))
    .join(" ")
    .trim();
  const type = (el.getAttribute("type") ?? "").toLowerCase();
  const isButtonInput = el.tagName === "INPUT" && /^(submit|button|reset)$/.test(type);
  // Legacy table layouts: <td>Name</td><td><input></td>
  const cell = /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && !isButtonInput ? el.closest("td") : null;

  const text =
    labelledBy ||
    textOf((el as HTMLInputElement).labels?.[0]) ||
    el.getAttribute("aria-label") ||
    (/^(BUTTON|A)$/.test(el.tagName) ? textOf(el) : "") ||
    (isButtonInput ? el.getAttribute("value") : "") ||
    el.querySelector("img[alt]")?.getAttribute("alt") ||
    el.getAttribute("alt") ||
    textOf(cell?.previousElementSibling) ||
    el.getAttribute("placeholder") ||
    el.getAttribute("title") ||
    el.getAttribute("name") ||
    "";
  return text.replace(/\s+/g, " ").trim().slice(0, 120);
}

/**
 * snapshot: safe-to-send description (never includes what the user typed).
 * registry: stays in the page; maps our ids back to the real elements.
 */
export function extractPage(doc: Document) {
  const registry = new Map<string, Element>();
  const formIds = new Map<HTMLFormElement, string>();
  const elements: FieldInfo[] = [];

  doc.querySelectorAll(SELECTOR).forEach((el) => {
    const tag = el.tagName.toLowerCase() as FieldInfo["tag"];
    const rawType = (el.getAttribute("type") ?? "").toLowerCase();
    const type = tag === "input" && rawType === "" ? "text" : rawType;
    if (type === "hidden" || el.closest("[hidden], [aria-hidden='true']")) return;

    const id = `mw-${elements.length}`;
    const info: FieldInfo = {
      id,
      tag,
      type,
      label: labelFor(el),
      required: el.hasAttribute("required"),
      disabled: el.matches(":disabled"),
      readOnly: (tag === "input" || tag === "textarea") && el.hasAttribute("readonly"),
    };
    const form = (el as HTMLInputElement).form;
    if (form) {
      let formId = formIds.get(form);
      if (!formId) {
        formId = `form-${formIds.size}`;
        formIds.set(form, formId);
      }
      info.formId = formId;
    }
    if (el.tagName === "SELECT") {
      info.options = Array.from((el as HTMLSelectElement).options, (o) => o.text.trim());
    }
    registry.set(id, el);
    elements.push(info);
  });

  return { snapshot: { title: doc.title, elements } as PageSnapshot, registry };
}