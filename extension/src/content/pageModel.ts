import { extractPage, type FieldInfo } from "./extract";

export type BlockType =
  | "header"
  | "nav"
  | "heading"
  | "text"
  | "list"
  | "table"
  | "notice"
  | "form"
  | "footer"
  | "unknown";

export interface LinkInfo {
  id: string;
  label: string;
  href: string;
}

export interface PageBlock {
  id: string;
  type: BlockType;
  level?: number;
  text?: string;
  links?: LinkInfo[];
  items?: string[];
  headers?: string[];
  rows?: string[][];
  fields?: FieldInfo[];
  children?: PageBlock[];
}

export interface PageModel {
  title: string;
  blocks: PageBlock[];
}

export interface SkeletonLink {
  id: string;
  label: string;
}

export interface SkeletonField {
  id: string;
  tag: FieldInfo["tag"];
  type: string;
  label: string;
  required: boolean;
}

export interface SkeletonBlock {
  id: string;
  type: BlockType;
  order: number;
  level?: number;
  text?: string;
  linkCount?: number;
  links?: SkeletonLink[];
  itemCount?: number;
  headers?: string[];
  rowCount?: number;
  charCount?: number;
  fieldCount?: number;
  fields?: SkeletonField[];
  children?: SkeletonBlock[];
}

export interface PageSkeleton {
  title: string;
  blockCount: number;
  blocks: SkeletonBlock[];
}

const MAX_BLOCKS = 60;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const LONG_DIGITS_RE = /\d{5,}/g;
const IGNORED_SELECTOR = "#morphweb-root, script, style, noscript, template, [hidden], [aria-hidden='true']";

function cleanText(raw: string | null | undefined): string {
  return (raw ?? "").replace(/\s+/g, " ").trim();
}

function redact(raw: string): string {
  return cleanText(raw)
    .replace(EMAIL_RE, "[email]")
    .replace(LONG_DIGITS_RE, "[number]");
}

function isSkipped(el: Element): boolean {
  if (el.matches(IGNORED_SELECTOR) || el.closest(IGNORED_SELECTOR)) return true;
  if (el instanceof HTMLElement) {
    if (el.hidden || el.style.display === "none" || el.style.visibility === "hidden") {
      return true;
    }
  }
  return false;
}

function visibleTextOf(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  if (node.nodeType === Node.ELEMENT_NODE) {
    const el = node as Element;
    if (isSkipped(el)) return "";
    return Array.from(el.childNodes, visibleTextOf).join(" ");
  }
  return "";
}

function isLayoutTable(table: Element): boolean {
  const role = (table.getAttribute("role") ?? "").toLowerCase();
  if (role === "presentation" || role === "none") return true;
  if (table.querySelector("table, form, marquee, nav, header, footer, h1, h2, h3, h4, h5, h6")) {
    return true;
  }
  const hasHeaderCells = table.querySelector("thead, th") !== null;
  if (hasHeaderCells) return false;
  const rows = Array.from(table.querySelectorAll(":scope > tbody > tr, :scope > tr"));
  if (rows.length <= 1) return true;
  const maxCols = Math.max(0, ...rows.map((r) => r.querySelectorAll(":scope > td, :scope > th").length));
  return maxCols < 2;
}

function isNavLike(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  const role = (el.getAttribute("role") ?? "").toLowerCase();
  if (tag === "nav" || role === "navigation") return true;
  const links = Array.from(el.querySelectorAll("a[href]")).filter((a) => !isSkipped(a));
  if (links.length < 2) return false;
  if (el.querySelector("input, select, textarea, table, h1, h2, h3, h4, h5, h6")) return false;
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll("a[href]").forEach((a) => a.remove());
  const nonLinkText = cleanText(clone.textContent).replace(/[|•·/\->]+/g, "").trim();
  return nonLinkText.length <= 20;
}

function isNoticeLike(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  const role = (el.getAttribute("role") ?? "").toLowerCase();
  if (tag === "marquee" || tag === "mark" || tag === "blink") return true;
  if (role === "alert" || role === "status") return true;
  const marker = `${el.id} ${el.className ?? ""}`;
  return /\b(notice|alert|marquee|ticker|breaking|announcement|highlight)\b/i.test(marker);
}

function isHeaderLike(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  const role = (el.getAttribute("role") ?? "").toLowerCase();
  if (tag === "header" || role === "banner") return true;
  const marker = `${el.id} ${el.className ?? ""}`;
  return /\b(header|banner|masthead|topbar)\b/i.test(marker) && !el.querySelector("form");
}

function isFooterLike(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  const role = (el.getAttribute("role") ?? "").toLowerCase();
  if (tag === "footer" || role === "contentinfo") return true;
  const marker = `${el.id} ${el.className ?? ""}`;
  if (/\b(footer|copyright|bottombar)\b/i.test(marker)) return true;
  const text = cleanText(el.textContent);
  return /^(©|copyright\b)/i.test(text) && text.length <= 160;
}

function headingLevel(el: Element): number | null {
  const tag = el.tagName.toLowerCase();
  const match = /^h([1-6])$/.exec(tag);
  if (match) return Number(match[1]);
  if ((el.getAttribute("role") ?? "").toLowerCase() === "heading") {
    const ariaLevel = Number(el.getAttribute("aria-level"));
    return ariaLevel >= 1 && ariaLevel <= 6 ? ariaLevel : 2;
  }
  return null;
}

export function buildPageModel(doc: Document): {
  model: PageModel;
  registry: Map<string, Element>;
} {
  const { snapshot, registry } = extractPage(doc);
  const elementToId = new Map<Element, string>();
  for (const [id, el] of registry) {
    elementToId.set(el, id);
  }
  const fieldById = new Map(snapshot.elements.map((f) => [f.id, f]));

  let extraControlSeq = snapshot.elements.length;
  let blockSeq = 0;
  let blockCount = 0;

  const ensureId = (el: Element): string => {
    const existing = elementToId.get(el);
    if (existing) return existing;
    const id = `mw-${extraControlSeq++}`;
    elementToId.set(el, id);
    registry.set(id, el);
    return id;
  };

  const collectLinks = (root: Element): LinkInfo[] => {
    const links: LinkInfo[] = [];
    root.querySelectorAll("a[href]").forEach((a) => {
      if (isSkipped(a)) return;
      links.push({
        id: ensureId(a),
        label: cleanText(visibleTextOf(a) || a.getAttribute("aria-label") || a.getAttribute("title")),
        href: a.getAttribute("href") ?? "",
      });
    });
    return links;
  };

  const collectFormFields = (formEl: Element): FieldInfo[] => {
    const fields: FieldInfo[] = [];
    const seenIds = new Set<string>();
    formEl.querySelectorAll("input, select, textarea, button, a[href]").forEach((ctrl) => {
      const id = elementToId.get(ctrl);
      const info = id ? fieldById.get(id) : undefined;
      if (info && !seenIds.has(info.id)) {
        seenIds.add(info.id);
        fields.push(info);
      }
    });
    // Also include controls linked externally via form="id"
    if (formEl.tagName === "FORM") {
      for (const [id, el] of registry) {
        if ((el as HTMLInputElement).form === formEl && !seenIds.has(id)) {
          const info = fieldById.get(id);
          if (info) {
            seenIds.add(id);
            fields.push(info);
          }
        }
      }
    }
    return fields;
  };

  const nextBlockId = () => `blk-${blockSeq++}`;

  const parseContainerChildren = (container: Element): PageBlock[] => {
    const out: PageBlock[] = [];
    for (const child of Array.from(container.children)) {
      if (blockCount >= MAX_BLOCKS) break;
      out.push(...visitElement(child));
    }
    return out;
  };

  const visitElement = (el: Element): PageBlock[] => {
    if (blockCount >= MAX_BLOCKS || isSkipped(el)) return [];

    const tag = el.tagName.toLowerCase();
    const role = (el.getAttribute("role") ?? "").toLowerCase();

    if (tag === "frameset" || tag === "frame" || tag === "iframe") {
      blockCount++;
      return [{ id: nextBlockId(), type: "unknown", text: tag }];
    }

    if (tag === "form" || role === "form") {
      const fields = collectFormFields(el);
      blockCount++;
      return [{ id: nextBlockId(), type: "form", fields }];
    }

    const hLevel = headingLevel(el);
    if (hLevel !== null) {
      const text = cleanText(visibleTextOf(el));
      if (!text) return [];
      blockCount++;
      return [{ id: nextBlockId(), type: "heading", level: hLevel, text }];
    }

    if (isNoticeLike(el)) {
      const text = cleanText(visibleTextOf(el));
      if (!text) return [];
      const links = collectLinks(el);
      blockCount++;
      return [
        {
          id: nextBlockId(),
          type: "notice",
          text,
          ...(links.length ? { links } : {}),
        },
      ];
    }

    if (isHeaderLike(el)) {
      blockCount++;
      const block: PageBlock = { id: nextBlockId(), type: "header" };
      const children = parseContainerChildren(el);
      if (children.length) {
        block.children = children;
      } else {
        const text = cleanText(visibleTextOf(el));
        if (text) block.text = text;
        const links = collectLinks(el);
        if (links.length) block.links = links;
      }
      return [block];
    }

    if (isFooterLike(el)) {
      blockCount++;
      const block: PageBlock = { id: nextBlockId(), type: "footer" };
      const children = parseContainerChildren(el);
      if (children.length) {
        block.children = children;
      } else {
        const text = cleanText(visibleTextOf(el));
        if (text) block.text = text;
        const links = collectLinks(el);
        if (links.length) block.links = links;
      }
      return [block];
    }

    if (isNavLike(el)) {
      const links = collectLinks(el);
      if (!links.length) return [];
      blockCount++;
      return [{ id: nextBlockId(), type: "nav", links }];
    }

    if (tag === "table" || role === "table" || role === "grid") {
      if (tag === "table" && isLayoutTable(el)) {
        const blocks: PageBlock[] = [];
        const rows = Array.from(el.querySelectorAll(":scope > tbody > tr, :scope > tr"));
        for (const row of rows) {
          for (const cell of Array.from(row.children)) {
            if (blockCount >= MAX_BLOCKS) break;
            blocks.push(...visitElement(cell));
          }
        }
        return blocks;
      }

      const headers = Array.from(el.querySelectorAll("thead th, tr:first-child th"))
        .filter((th) => !isSkipped(th))
        .map((th) => cleanText(visibleTextOf(th)));
      const allRows = Array.from(el.querySelectorAll("tbody > tr, :scope > tr"));
      const dataRows = allRows
        .filter((tr, idx) => !(idx === 0 && tr.querySelector("th") && !tr.querySelector("td")))
        .map((tr) =>
          Array.from(tr.querySelectorAll(":scope > td, :scope > th"))
            .filter((cell) => !isSkipped(cell))
            .map((cell) => cleanText(visibleTextOf(cell))),
        )
        .filter((cells) => cells.some(Boolean));

      blockCount++;
      return [{ id: nextBlockId(), type: "table", headers, rows: dataRows }];
    }

    if (tag === "ul" || tag === "ol" || tag === "dl" || role === "list") {
      const items = Array.from(el.children)
        .filter((li) => !isSkipped(li))
        .map((li) => cleanText(visibleTextOf(li)))
        .filter(Boolean);
      if (!items.length) return [];
      const links = collectLinks(el);
      blockCount++;
      return [
        {
          id: nextBlockId(),
          type: "list",
          items,
          ...(links.length ? { links } : {}),
        },
      ];
    }

    // Recurse into structural containers if they hold child elements that look like blocks
    const hasBlockDescendants =
      el.querySelector(
        "header, nav, footer, form, table, ul, ol, dl, marquee, h1, h2, h3, h4, h5, h6, p, blockquote, div, center, section, article, main, aside",
      ) !== null;

    if (hasBlockDescendants && !/^(p|blockquote|pre|address)$/i.test(tag)) {
      return parseContainerChildren(el);
    }

    // Legacy bold/font title line (e.g. <center><font size="5"><b>Welcome</b></font></center>)
    if (/^(center|font|b|strong)$/i.test(tag)) {
      const text = cleanText(visibleTextOf(el));
      if (!text) return [];
      const hasBigFont =
        tag === "font" && Number(el.getAttribute("size") ?? 0) >= 4 ||
        el.querySelector("font[size='4'], font[size='5'], font[size='6'], font[size='7']") !== null;
      if ((hasBigFont || tag === "b" || tag === "strong") && text.length <= 100 && !el.querySelector("a[href]")) {
        blockCount++;
        return [{ id: nextBlockId(), type: "heading", level: 2, text }];
      }
    }

    const text = cleanText(visibleTextOf(el));
    const links = collectLinks(el);
    if (!text && !links.length) return [];
    blockCount++;
    return [
      {
        id: nextBlockId(),
        type: "text",
        text,
        ...(links.length ? { links } : {}),
      },
    ];
  };

  const root = doc.body ?? doc.documentElement;
  const blocks = root ? parseContainerChildren(root) : [];

  return {
    model: { title: cleanText(doc.title), blocks },
    registry,
  };
}

function toSkeletonBlock(block: PageBlock, order: number): SkeletonBlock {
  const out: SkeletonBlock = { id: block.id, type: block.type, order };

  if (block.type === "heading" && block.text) {
    out.level = block.level;
    out.text = redact(block.text).slice(0, 80);
  } else if (block.type === "nav") {
    const links = block.links ?? [];
    out.linkCount = links.length;
    out.links = links.map((l) => ({ id: l.id, label: redact(l.label).slice(0, 40) }));
  } else if (block.type === "table") {
    out.headers = (block.headers ?? []).map((h) => redact(h).slice(0, 40));
    out.rowCount = block.rows?.length ?? 0;
  } else if (block.type === "list") {
    out.itemCount = block.items?.length ?? 0;
    if (block.links?.length) {
      out.links = block.links.map((l) => ({ id: l.id, label: redact(l.label).slice(0, 40) }));
    }
  } else if (block.type === "text" || block.type === "notice") {
    out.charCount = block.text?.length ?? 0;
    if (block.links?.length) {
      out.links = block.links.map((l) => ({ id: l.id, label: redact(l.label).slice(0, 40) }));
    }
  } else if (block.type === "form") {
    const fields = block.fields ?? [];
    out.fieldCount = fields.length;
    out.fields = fields.map(({ id, tag, type, label, required }) => ({
      id,
      tag,
      type,
      label: redact(label).slice(0, 40),
      required,
    }));
  } else if (block.type === "header" || block.type === "footer" || block.type === "unknown") {
    if (block.children?.length) {
      out.children = block.children.map((child, idx) => toSkeletonBlock(child, idx));
    } else if (block.links?.length) {
      out.linkCount = block.links.length;
      out.links = block.links.map((l) => ({ id: l.id, label: redact(l.label).slice(0, 40) }));
    }
  }

  return out;
}

/**
 * Strips all paragraph text, table cells, form values, URLs, and personal data,
 * returning only the structural skeleton safe to send to the AI.
 */
export function toSkeleton(model: PageModel): PageSkeleton {
  return {
    title: redact(model.title).slice(0, 80),
    blockCount: model.blocks.length,
    blocks: model.blocks.map((block, idx) => toSkeletonBlock(block, idx)),
  };
}
