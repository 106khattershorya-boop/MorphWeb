import type { FieldInfo } from "../content/extract";
import { toSkeleton, type PageModel } from "../content/pageModel";
import { validatePlan, type LayoutPlan } from "../redesign/plan";

export interface LayoutField {
  id: string;
  label: string;
}

export interface LayoutSection {
  title: string;
  fields: LayoutField[];
}

export interface LayoutResponse {
  heading: string;
  sections: LayoutSection[];
}

export type LayoutResult =
  | { ok: true; layout: LayoutResponse }
  | { ok: false; message: string };

export function toLayoutPayload(fields: FieldInfo[]) {
  return fields.map(({ id, tag, type, label, required }) => ({
    id,
    tag,
    type,
    label,
    required,
  }));
}

export function validateLayoutResponse(data: unknown, expectedIds: string[]): LayoutResponse | null {
  if (!data || typeof data !== "object") return null;
  const obj = data as Record<string, unknown>;
  if (typeof obj.heading !== "string" || !Array.isArray(obj.sections)) return null;

  const expectedSet = new Set(expectedIds);
  const seen = new Set<string>();
  const sections: LayoutSection[] = [];

  for (const rawSection of obj.sections) {
    if (!rawSection || typeof rawSection !== "object") return null;
    const sec = rawSection as Record<string, unknown>;
    if (typeof sec.title !== "string" || !Array.isArray(sec.fields)) return null;

    const sectionFields: LayoutField[] = [];
    for (const rawField of sec.fields) {
      if (!rawField || typeof rawField !== "object") return null;
      const f = rawField as Record<string, unknown>;
      if (typeof f.id !== "string" || typeof f.label !== "string") return null;
      if (!expectedSet.has(f.id) || seen.has(f.id)) return null;
      seen.add(f.id);
      sectionFields.push({ id: f.id, label: f.label });
    }
    sections.push({ title: sec.title, fields: sectionFields });
  }

  if (seen.size !== expectedIds.length) return null;
  return { heading: obj.heading, sections };
}

export async function requestAiLayout(fields: FieldInfo[]): Promise<LayoutResult> {
  try {
    const response = (await chrome.runtime.sendMessage({
      type: "MORPHWEB_LAYOUT",
      fields: toLayoutPayload(fields),
    })) as { ok?: boolean; layout?: unknown; error?: string } | undefined;

    if (!response?.ok) {
      return { ok: false, message: response?.error || "Could not improve layout." };
    }

    const validated = validateLayoutResponse(
      response.layout,
      fields.map((f) => f.id),
    );
    if (!validated) {
      return { ok: false, message: "Received an invalid layout from AI." };
    }

    return { ok: true, layout: validated };
  } catch {
    return { ok: false, message: "Could not reach AI layout service." };
  }
}

export type PlanResult =
  | { ok: true; plan: LayoutPlan }
  | { ok: false; message: string };

export async function requestAiPlan(model: PageModel): Promise<PlanResult> {
  try {
    const skeleton = toSkeleton(model);
    const response = (await chrome.runtime.sendMessage({
      type: "MORPHWEB_PLAN",
      skeleton,
    })) as { ok?: boolean; plan?: unknown; error?: string } | undefined;

    if (!response?.ok) {
      return { ok: false, message: response?.error || "Could not improve layout." };
    }

    const validated = validatePlan(response.plan, model);
    if (!validated) {
      return { ok: false, message: "Received an invalid layout plan from AI." };
    }

    return { ok: true, plan: validated };
  } catch {
    return { ok: false, message: "Could not reach AI plan service." };
  }
}
