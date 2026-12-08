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

export interface LayoutSectionPlan {
  component: ComponentName;
  blockIds: string[];
}

export interface LayoutPlan {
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
  if (!plan || typeof plan !== "object") return null;
  const rawSections = (plan as { sections?: unknown }).sections;
  if (!Array.isArray(rawSections)) return null;

  const knownIds = new Set(model.blocks.map((b) => b.id));
  const usedIds = new Set<string>();
  const sections: LayoutSectionPlan[] = [];

  for (const raw of rawSections) {
    if (!raw || typeof raw !== "object") return null;
    const sec = raw as { component?: unknown; blockIds?: unknown };
    if (typeof sec.component !== "string" || !KNOWN_COMPONENTS.has(sec.component as ComponentName)) {
      return null;
    }
    if (!Array.isArray(sec.blockIds)) return null;

    const blockIds: string[] = [];
    for (const id of sec.blockIds) {
      if (typeof id !== "string" || !knownIds.has(id) || usedIds.has(id)) {
        return null;
      }
      usedIds.add(id);
      blockIds.push(id);
    }
    sections.push({ component: sec.component as ComponentName, blockIds });
  }

  return { sections };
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
