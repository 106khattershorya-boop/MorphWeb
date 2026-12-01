export type ActionResult = { ok: true } | { ok: false; message: string };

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

/** Updates a text input, textarea, or select on the original page and fires input/change events. */
export function updateControlValue(
  registry: Map<string, Element>,
  id: string,
  value: string,
): ActionResult {
  const target = getActiveControl(registry, id);
  if (typeof target === "string") return { ok: false, message: target };

  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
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

/** Clicks the original button element on the page. */
export function clickControl(registry: Map<string, Element>, id: string): ActionResult {
  const target = getActiveControl(registry, id);
  if (typeof target === "string") return { ok: false, message: target };
  if (!(target instanceof HTMLElement)) return { ok: false, message: "Control cannot be clicked." };

  target.click();
  return { ok: true };
}
