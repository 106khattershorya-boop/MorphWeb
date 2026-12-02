import type { FieldInfo } from "../content/extract";

export type ActionResult = { ok: true } | { ok: false; message: string };

export interface InitialFieldState {
  defaultValue?: string;
  defaultChecked?: boolean;
  radioName?: string;
  unsupported?: boolean;
}

function getActiveControl(registry: Map<string, Element>, id: string): Element | string {
  const el = registry.get(id);
  if (!el || !el.isConnected) return "Control is no longer on the page.";
  if (el.matches(":disabled")) return "Control is disabled.";
  return el;
}

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) {
    setter.call(el, value);
  } else {
    el.value = value;
  }
}

/** Reads initial UI state from the original element without copying password or file values. */
export function getInitialFieldState(
  registry: Map<string, Element>,
  field: FieldInfo,
): InitialFieldState {
  if (field.tag === "input" && field.type === "file") {
    return { unsupported: true };
  }
  if (field.tag === "input" && field.type === "password") {
    return {};
  }

  const el = registry.get(field.id);
  if (field.tag === "input" && (field.type === "checkbox" || field.type === "radio")) {
    const checked = el instanceof HTMLInputElement ? el.checked : false;
    const origName = el instanceof HTMLInputElement ? el.getAttribute("name") : null;
    const radioName =
      field.type === "radio" && origName
        ? `mw-radio-${field.formId ?? "no-form"}-${origName}`
        : undefined;
    return { defaultChecked: checked, radioName };
  }

  if (field.tag === "select" && el instanceof HTMLSelectElement) {
    const selected = el.selectedIndex >= 0 ? el.options[el.selectedIndex] : undefined;
    return { defaultValue: selected ? selected.text.trim() : undefined };
  }

  if (field.tag === "textarea" && el instanceof HTMLTextAreaElement) {
    return { defaultValue: el.value };
  }

  if (field.tag === "input" && el instanceof HTMLInputElement) {
    return { defaultValue: el.value };
  }

  return {};
}

/** Returns the live checked state of a connected checkbox or radio on the original page. */
export function isControlChecked(registry: Map<string, Element>, id: string): boolean | undefined {
  const el = registry.get(id);
  if (el instanceof HTMLInputElement && el.isConnected && (el.type === "checkbox" || el.type === "radio")) {
    return el.checked;
  }
  return undefined;
}

/** Updates a text input, textarea, or select on the original page and fires input/change events. */
export function updateControlValue(
  registry: Map<string, Element>,
  id: string,
  value: string,
): ActionResult {
  const target = getActiveControl(registry, id);
  if (typeof target === "string") return { ok: false, message: target };

  if (target instanceof HTMLInputElement) {
    if (target.type === "file") return { ok: false, message: "File inputs are not supported." };
    if (target.type === "checkbox" || target.type === "radio") {
      return { ok: false, message: "Control cannot be edited." };
    }
    if (target.readOnly) return { ok: false, message: "Control is read-only." };
    setNativeValue(target, value);
  } else if (target instanceof HTMLTextAreaElement) {
    if (target.readOnly) return { ok: false, message: "Control is read-only." };
    setNativeValue(target, value);
  } else if (target instanceof HTMLSelectElement) {
    const matched = Array.from(target.options).find(
      (opt) => opt.value === value || opt.text.trim() === value,
    );
    setNativeValue(target, matched ? matched.value : value);
  } else {
    return { ok: false, message: "Control cannot be edited." };
  }

  target.dispatchEvent(new Event("input", { bubbles: true }));
  target.dispatchEvent(new Event("change", { bubbles: true }));
  return { ok: true };
}

/** Clicks an original checkbox or radio only if its checked state differs from desiredChecked. */
export function syncCheckable(
  registry: Map<string, Element>,
  id: string,
  desiredChecked: boolean,
): ActionResult {
  const target = getActiveControl(registry, id);
  if (typeof target === "string") return { ok: false, message: target };
  if (
    !(target instanceof HTMLInputElement) ||
    (target.type !== "checkbox" && target.type !== "radio")
  ) {
    return { ok: false, message: "Control cannot be toggled." };
  }

  if (target.checked !== desiredChecked) {
    target.click();
  }
  return { ok: true };
}

/** Clicks the original button element on the page. */
export function clickControl(registry: Map<string, Element>, id: string): ActionResult {
  const target = getActiveControl(registry, id);
  if (typeof target === "string") return { ok: false, message: target };
  if (!(target instanceof HTMLElement)) return { ok: false, message: "Control cannot be clicked." };

  target.click();
  return { ok: true };
}
