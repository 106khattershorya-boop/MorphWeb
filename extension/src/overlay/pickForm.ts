import type { FieldInfo } from "../content/extract";

const BUTTON_TYPES = ["submit", "button", "reset", "image"];

export const isButton = (f: FieldInfo) =>
  f.tag === "button" || (f.tag === "input" && BUTTON_TYPES.includes(f.type));

export const isSubmitButton = (f: FieldInfo) =>
  (f.tag === "button" && (f.type === "" || f.type === "submit")) ||
  (f.tag === "input" && (f.type === "submit" || f.type === "image"));

/** Controls of the form with the most fillable fields (links are ignored). */
export function pickForm(elements: FieldInfo[]): FieldInfo[] {
  const groups = new Map<string, FieldInfo[]>();
  for (const el of elements) {
    if (el.tag === "a") continue;
    const key = el.formId ?? "no-form";
    groups.set(key, [...(groups.get(key) ?? []), el]);
  }
  const fillable = (g: FieldInfo[]) => g.filter((f) => !isButton(f)).length;
  const best = [...groups.values()].sort((a, b) => fillable(b) - fillable(a))[0];
  return best && fillable(best) > 0 ? best : [];
}
