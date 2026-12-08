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

  for (const block of model.blocks) {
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
