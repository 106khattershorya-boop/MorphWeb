import type { PageBlock, PageModel } from "../content/pageModel";

export type ComponentName =
  | "topbar"
  | "hero"
  | "noticeStrip"
  | "cardGrid"
  | "content"
  | "dataTable"
  | "formCard"
  | "accordion"
  | "footer";

export type PlanVariant = "compact" | "wide" | "cols-2" | "cols-3" | "cols-4";
export type LayoutTemplate = "single" | "withSidebar" | "dashboard";
export type PlanPlacement = "main" | "side";
export type PlanDensity = "comfortable" | "compact";

export interface LayoutSectionPlan {
  component: ComponentName;
  blockIds: string[];
  variant?: PlanVariant;
  placement?: PlanPlacement;
}

export interface LayoutPlan {
  template?: LayoutTemplate;
  density?: PlanDensity;
  primaryLinkIds?: string[];
  sections: LayoutSectionPlan[];
}

const KNOWN_COMPONENTS = new Set<ComponentName>([
  "topbar",
  "hero",
  "noticeStrip",
  "cardGrid",
  "content",
  "dataTable",
  "formCard",
  "accordion",
  "footer",
]);

const KNOWN_VARIANTS = new Set<PlanVariant>(["compact", "wide", "cols-2", "cols-3", "cols-4"]);
const KNOWN_TEMPLATES = new Set<LayoutTemplate>(["single", "withSidebar", "dashboard"]);
const KNOWN_PLACEMENTS = new Set<PlanPlacement>(["main", "side"]);
const KNOWN_DENSITIES = new Set<PlanDensity>(["comfortable", "compact"]);

function collectModelLinkIds(blocks: PageBlock[]): Set<string> {
  const ids = new Set<string>();
  for (const b of blocks) {
    if (b.links) {
      for (const l of b.links) ids.add(l.id);
    }
    if (b.children) {
      for (const id of collectModelLinkIds(b.children)) ids.add(id);
    }
  }
  return ids;
}

const COMPONENT_BLOCK_TYPES: Partial<Record<ComponentName, Set<PageBlock["type"]>>> = {
  cardGrid: new Set(["list", "nav"]),
  dataTable: new Set(["table"]),
  formCard: new Set(["form"]),
  noticeStrip: new Set(["notice"]),
};

const HEADING_LEAD_COMPONENTS = new Set<ComponentName>([
  "cardGrid",
  "dataTable",
  "formCard",
  "content",
]);

function mapBlockToComponent(block: PageBlock, seenHero: boolean): ComponentName {
  switch (block.type) {
    case "header":
    case "nav":
      return "topbar";
    case "heading":
      return seenHero ? "content" : "hero";
    case "notice":
      return "noticeStrip";
    case "list":
      return block.links?.length ? "cardGrid" : "content";
    case "text":
      return "content";
    case "table":
      return "dataTable";
    case "form":
      return "formCard";
    case "footer":
      return "footer";
    case "unknown":
    default:
      return "accordion";
  }
}

export function buildDefaultPlan(model: PageModel): LayoutPlan {
  const sections: LayoutSectionPlan[] = [];
  let seenHero = false;

  for (let i = 0; i < model.blocks.length; i++) {
    const block = model.blocks[i];
    const next = model.blocks[i + 1];

    // Pair a non-hero heading directly before a link list into cardGrid
    if (seenHero && block.type === "heading" && next?.type === "list" && next.links?.length) {
      sections.push({ component: "cardGrid", blockIds: [block.id, next.id] });
      i++;
      continue;
    }

    const component = mapBlockToComponent(block, seenHero);
    if (component === "hero") seenHero = true;

    const prev = sections[sections.length - 1];
    const canGroup =
      prev &&
      prev.component === component &&
      (component === "topbar" || component === "noticeStrip" || component === "content");

    if (canGroup) {
      prev.blockIds.push(block.id);
    } else {
      sections.push({ component, blockIds: [block.id] });
    }
  }

  return { sections };
}

export function validatePlan(plan: unknown, model: PageModel): LayoutPlan | null {
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) return null;
  const planObj = plan as Record<string, unknown>;
  const allowedPlanKeys = new Set(["template", "density", "primaryLinkIds", "sections"]);
  if (Object.keys(planObj).some((k) => !allowedPlanKeys.has(k))) return null;

  if (
    planObj.template !== undefined &&
    planObj.template !== null &&
    (typeof planObj.template !== "string" || !KNOWN_TEMPLATES.has(planObj.template as LayoutTemplate))
  ) {
    return null;
  }
  if (
    planObj.density !== undefined &&
    planObj.density !== null &&
    (typeof planObj.density !== "string" || !KNOWN_DENSITIES.has(planObj.density as PlanDensity))
  ) {
    return null;
  }
  if (
    planObj.primaryLinkIds !== undefined &&
    planObj.primaryLinkIds !== null &&
    !Array.isArray(planObj.primaryLinkIds)
  ) {
    return null;
  }

  const template: LayoutTemplate =
    typeof planObj.template === "string" ? (planObj.template as LayoutTemplate) : "single";
  const density: PlanDensity =
    typeof planObj.density === "string" ? (planObj.density as PlanDensity) : "comfortable";

  const rawSections = planObj.sections;
  if (!Array.isArray(rawSections)) return null;

  const blockTypeById = new Map(model.blocks.map((b) => [b.id, b.type]));
  const knownLinkIds = collectModelLinkIds(model.blocks);
  const usedIds = new Set<string>();
  const sections: LayoutSectionPlan[] = [];

  for (const raw of rawSections) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const secKeys = Object.keys(raw as Record<string, unknown>);
    if (
      secKeys.some(
        (k) => k !== "component" && k !== "blockIds" && k !== "variant" && k !== "placement",
      )
    ) {
      return null;
    }

    const sec = raw as {
      component?: unknown;
      blockIds?: unknown;
      variant?: unknown;
      placement?: unknown;
    };
    if (typeof sec.component !== "string" || !KNOWN_COMPONENTS.has(sec.component as ComponentName)) {
      return null;
    }
    const component = sec.component as ComponentName;
    if (
      sec.variant !== undefined &&
      sec.variant !== null &&
      (typeof sec.variant !== "string" || !KNOWN_VARIANTS.has(sec.variant as PlanVariant))
    ) {
      return null;
    }
    if (
      sec.placement !== undefined &&
      sec.placement !== null &&
      (typeof sec.placement !== "string" || !KNOWN_PLACEMENTS.has(sec.placement as PlanPlacement))
    ) {
      return null;
    }
    if (!Array.isArray(sec.blockIds)) return null;

    const allowedTypes = COMPONENT_BLOCK_TYPES[component];
    const blockIds: string[] = [];
    for (let idx = 0; idx < sec.blockIds.length; idx++) {
      const id = sec.blockIds[idx];
      if (typeof id !== "string" || !blockTypeById.has(id) || usedIds.has(id)) {
        continue;
      }
      const btype = blockTypeById.get(id)!;
      const isLeadingHeading =
        idx === 0 && btype === "heading" && HEADING_LEAD_COMPONENTS.has(component);
      if (!isLeadingHeading && allowedTypes && !allowedTypes.has(btype)) {
        continue;
      }
      blockIds.push(id);
    }

    const onlyHeadingInStrictSection =
      blockIds.length > 0 &&
      (component === "cardGrid" || component === "dataTable" || component === "formCard") &&
      blockIds.every((id) => blockTypeById.get(id) === "heading");

    if (blockIds.length === 0 || onlyHeadingInStrictSection) {
      continue;
    }

    for (const id of blockIds) {
      usedIds.add(id);
    }

    const out: LayoutSectionPlan = { component, blockIds };
    if (typeof sec.variant === "string") {
      out.variant = sec.variant as PlanVariant;
    }
    if (sec.placement === "side" && template === "withSidebar") {
      out.placement = "side";
    } else if (typeof sec.placement === "string") {
      out.placement = "main";
    }
    sections.push(out);
  }

  if (sections.length === 0) return null;

  const missingBlocks = model.blocks.filter((b) => !usedIds.has(b.id));
  if (missingBlocks.length > 0) {
    const fallback = buildDefaultPlan({ ...model, blocks: missingBlocks });
    sections.push(...fallback.sections);
  }

  // Enforce original relative order for text blocks (placement is preserved per slot)
  const textOrder = new Map<string, number>();
  model.blocks.forEach((b, idx) => {
    if (b.type === "text") textOrder.set(b.id, idx);
  });
  const textSlots: Array<{ secIdx: number; idIdx: number; id: string }> = [];
  sections.forEach((sec, secIdx) => {
    sec.blockIds.forEach((id, idIdx) => {
      if (textOrder.has(id)) textSlots.push({ secIdx, idIdx, id });
    });
  });
  if (textSlots.length > 1) {
    const sortedIds = [...textSlots]
      .map((s) => s.id)
      .sort((a, b) => textOrder.get(a)! - textOrder.get(b)!);
    textSlots.forEach((slot, i) => {
      sections[slot.secIdx].blockIds[slot.idIdx] = sortedIds[i];
    });
  }

  const result: LayoutPlan = { template, density, sections };
  if (Array.isArray(planObj.primaryLinkIds)) {
    const seenLinks = new Set<string>();
    const keptLinks: string[] = [];
    for (const lid of planObj.primaryLinkIds) {
      if (typeof lid === "string" && knownLinkIds.has(lid) && !seenLinks.has(lid) && keptLinks.length < 3) {
        seenLinks.add(lid);
        keptLinks.push(lid);
      }
    }
    result.primaryLinkIds = keptLinks;
  }

  return result;
}

/** Verifies every block rendered by the default plan is also covered by the given plan. */
export function checkPlanCoverage(
  plan: LayoutPlan,
  model: PageModel,
): { ok: boolean; missingIds: string[] } {
  const defaultIds = buildDefaultPlan(model).sections.flatMap((s) => s.blockIds);
  const planIds = new Set(plan.sections.flatMap((s) => s.blockIds));
  const missingIds = defaultIds.filter((id) => !planIds.has(id));
  return { ok: missingIds.length === 0, missingIds };
}

/** Returns true when the page has non-form structural blocks worth a full-page redesign. */
export function hasUsefulBlocks(model: PageModel): boolean {
  return model.blocks.some((b) => b.type !== "form");
}

export const QUALITY_THRESHOLD = 60;

export interface QualityResult {
  score: number;
  ok: boolean;
  reason?: string;
  reasons: string[];
  components: {
    base: number;
    rawLinksPenalty: number;
    droppedSharePenalty: number;
    linkDensityPenalty: number;
    linkRunPenalty: number;
    imagesPenalty: number;
    buttonsPenalty: number;
    noContentPenalty: number;
  };
}

export function scorePageQuality(model: PageModel): QualityResult {
  const m = model.rawMetrics;
  const contentBlocks = model.blocks.filter((b) =>
    ["heading", "text", "list", "table", "notice", "form"].includes(b.type),
  ).length;

  const reasons: string[] = [];
  const components = {
    base: 100,
    rawLinksPenalty: 0,
    droppedSharePenalty: 0,
    linkDensityPenalty: 0,
    linkRunPenalty: 0,
    imagesPenalty: 0,
    buttonsPenalty: 0,
    noContentPenalty: 0,
  };

  if (m.rawLinks > 80) {
    components.rawLinksPenalty = 35;
    reasons.push(`rawLinks=${m.rawLinks}`);
  }
  if (m.droppedShare > 0.3) {
    components.droppedSharePenalty = 30;
    reasons.push(`droppedShare=${m.droppedShare}`);
  }
  if (m.linkDensity > 0.5) {
    components.linkDensityPenalty = 25;
    reasons.push(`linkDensity=${m.linkDensity}`);
  }
  if (m.longestLinkRunChars > 180) {
    components.linkRunPenalty = 20;
    reasons.push(`longestLinkRunChars=${m.longestLinkRunChars}`);
  }
  if (m.images > 30) {
    components.imagesPenalty = 15;
    reasons.push(`images=${m.images}`);
  }
  if (m.buttons > 40) {
    components.buttonsPenalty = 10;
    reasons.push(`buttons=${m.buttons}`);
  }
  if (contentBlocks < 1) {
    components.noContentPenalty = 20;
    reasons.push(`contentBlocks=${contentBlocks}`);
  }

  const totalPenalty =
    components.rawLinksPenalty +
    components.droppedSharePenalty +
    components.linkDensityPenalty +
    components.linkRunPenalty +
    components.imagesPenalty +
    components.buttonsPenalty +
    components.noContentPenalty;

  const score = Math.max(0, 100 - totalPenalty);
  const ok = score >= QUALITY_THRESHOLD && hasUsefulBlocks(model);

  return ok
    ? { score, ok, reasons, components }
    : {
        score,
        ok: false,
        reason: "Simple form view: this page is too complex for the full redesign.",
        reasons,
        components,
      };
}
