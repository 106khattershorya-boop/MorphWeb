// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import applyHtml from "../../demo/govt-portal/apply.html?raw";
import indexHtml from "../../demo/govt-portal/index.html?raw";
import noticesHtml from "../../demo/govt-portal/notices.html?raw";
import servicesHtml from "../../demo/govt-portal/services.html?raw";
import { buildPageModel, toSkeleton, type PageBlock, type SkeletonBlock } from "../src/content/pageModel";

const PAGES = {
  "index.html": indexHtml,
  "services.html": servicesHtml,
  "notices.html": noticesHtml,
  "apply.html": applyHtml,
};

function loadPortal(file: keyof typeof PAGES) {
  const doc = new DOMParser().parseFromString(PAGES[file], "text/html");
  return { doc, ...buildPageModel(doc) };
}

function collectBlockTypes(blocks: PageBlock[]): string[] {
  return blocks.flatMap((b) => [b.type, ...(b.children ? collectBlockTypes(b.children) : [])]);
}

function collectAllIds(blocks: PageBlock[]): string[] {
  return blocks.flatMap((b) => [
    b.id,
    ...(b.links?.map((l) => l.id) ?? []),
    ...(b.fields?.map((f) => f.id) ?? []),
    ...(b.children ? collectAllIds(b.children) : []),
  ]);
}

function collectSkeletonStrings(blocks: SkeletonBlock[]): string[] {
  return blocks.flatMap((b) => [
    b.text ?? "",
    ...(b.headers ?? []),
    ...(b.links?.map((l) => l.label) ?? []),
    ...(b.fields?.map((f) => f.label) ?? []),
    ...(b.children ? collectSkeletonStrings(b.children) : []),
  ]);
}

describe("buildPageModel on demo/govt-portal", () => {
  it("detects header, nav, notice, heading, text, and footer on index.html with unique ids and valid registry", () => {
    const { doc, model, registry } = loadPortal("index.html");
    const types = collectBlockTypes(model.blocks);

    expect(types).toContain("header");
    expect(types).toContain("nav");
    expect(types).toContain("notice");
    expect(types).toContain("heading");
    expect(types).toContain("text");
    expect(types).toContain("footer");

    const allIds = collectAllIds(model.blocks);
    expect(new Set(allIds).size).toBe(allIds.length);

    const navBlock = model.blocks.find((b) => b.type === "nav")!;
    expect(navBlock.links?.map((l) => l.label)).toEqual([
      "Home",
      "Services",
      "Public Notices",
      "Apply Online",
    ]);
    expect(navBlock.links?.[1].href).toBe("services.html");
    expect(registry.get(navBlock.links![1].id)).toBe(
      doc.querySelector('a[href="services.html"]'),
    );
  });

  it("detects list on services.html and strips query strings and descriptions from skeleton", () => {
    const { model } = loadPortal("services.html");
    const types = collectBlockTypes(model.blocks);
    expect(types).toContain("list");

    const skeleton = toSkeleton(model);
    const json = JSON.stringify(skeleton);
    expect(json).not.toContain("?service=birth");
    expect(json).not.toContain("Processing time 7 working days");
  });

  it("keeps full table cells locally on notices.html but only headers and rowCount in skeleton", () => {
    const { model } = loadPortal("notices.html");
    const tableBlock = model.blocks.find((b) => b.type === "table")!;

    expect(tableBlock.headers).toEqual(["Notice No.", "Date", "Subject", "Department"]);
    expect(tableBlock.rows).toHaveLength(3);
    expect(tableBlock.rows![0][2]).toContain("North Zone water pipeline");

    const skeleton = toSkeleton(model);
    const skelTable = skeleton.blocks.find((b) => b.type === "table")!;
    expect(skelTable.headers).toEqual(["Notice No.", "Date", "Subject", "Department"]);
    expect(skelTable.rowCount).toBe(3);
    expect(JSON.stringify(skeleton)).not.toContain("North Zone water pipeline");
    expect(JSON.stringify(skeleton)).not.toContain("NOT-2026-01");
  });

  it("detects form on apply.html, maps controls in registry, and omits values from skeleton", () => {
    const { doc, model, registry } = loadPortal("apply.html");
    const formBlock = model.blocks.find((b) => b.type === "form")!;

    expect(formBlock.fields?.length).toBeGreaterThanOrEqual(6);
    const applicantField = formBlock.fields!.find((f) => f.label === "Applicant Name")!;
    expect(registry.get(applicantField.id)).toBe(doc.querySelector('input[name="applicant"]'));

    const skeleton = toSkeleton(model);
    const json = JSON.stringify(skeleton);
    expect(json).not.toContain("Dummy Citizen");
    expect(json).not.toContain("citizen@demo-portal.example");
  });
});

describe("toSkeleton sanitization and filtering", () => {
  it("omits title, skips headings with @ or digits, trims headings to 60 and link labels to 40, and skips hidden/overlay nodes", () => {
    document.body.innerHTML = `
      <div id="morphweb-root"><p>Overlay secret</p></div>
      <script>console.log("ignore")</script>
      <style>.x{}</style>
      <div hidden><p>Hidden secret</p></div>
      <h1>${"H".repeat(75)}</h1>
      <h2>Contact admin@example.com ref 1234567890</h2>
      <nav>
        <a href="/go?token=abc">${"LinkLabel-".repeat(6)}</a>
        <a href="/about">About</a>
      </nav>
      <p>Paragraph body text that must never appear in skeleton</p>`;
    document.title = "Title " + "T".repeat(100);

    const { model } = buildPageModel(document);
    const skeleton = toSkeleton(model);
    const json = JSON.stringify(skeleton);

    expect("title" in skeleton).toBe(false);
    expect(json).not.toContain("Overlay secret");
    expect(json).not.toContain("Hidden secret");
    expect(json).not.toContain("Paragraph body text");
    expect(json).not.toContain("admin@example.com");
    expect(json).not.toContain("1234567890");
    expect(json).not.toContain("?token=abc");
    expect(json).not.toContain("Title T");

    const headings = skeleton.blocks.filter((b) => b.type === "heading");
    expect(headings[0].text).toBe("H".repeat(60));
    expect("text" in headings[1]).toBe(false);

    const nav = skeleton.blocks.find((b) => b.type === "nav")!;
    for (const link of nav.links!) {
      expect(link.label.length).toBeLessThanOrEqual(40);
    }
    for (const s of collectSkeletonStrings(skeleton.blocks)) {
      expect(s).not.toMatch(/admin@example\.com|1234567890/);
    }
  });

  it("caps total blocks", () => {
    document.body.innerHTML = Array.from({ length: 80 }, (_, i) => `<p>Block ${i}</p>`).join("");
    const { model } = buildPageModel(document);
    expect(model.blocks.length).toBeLessThanOrEqual(60);
  });

  it("drops bad link labels, uses aria-label/title/img alt, and deduplicates links and repeated groups", () => {
    document.body.innerHTML = `
      <header>Portal Title<br>Subtitle Line</header>
      <nav>
        <a href="/a">Home</a>
        <a href="/a">Home</a>
        <a href="javascript:void(0)">javascript:void(0)</a>
        <a href="https://example.com">https://example.com</a>
        <a href="/x">/some/path</a>
        <a href="/icon" aria-label="Settings"><img alt="Gear"></a>
      </nav>
      <ul>
        <li><a href="?lang=en">English</a></li>
        <li><a href="?lang=hi">Hindi</a></li>
      </ul>
      <ul>
        <li><a href="?lang=en">English</a></li>
        <li><a href="?lang=hi">Hindi</a></li>
      </ul>`;

    const { model } = buildPageModel(document);
    const header = model.blocks.find((b) => b.type === "header")!;
    expect(header.text).toBe("Portal Title");
    expect(header.subtitle).toBe("Subtitle Line");

    const nav = model.blocks.find((b) => b.type === "nav")!;
    expect(nav.links?.map((l) => l.label)).toEqual(["Home", "Settings"]);

    // Repeated language list appears only once
    const lists = model.blocks.filter((b) => b.type === "list");
    expect(lists).toHaveLength(1);
    expect(model.rawMetrics).toMatchObject({ rawLinks: 10, droppedLinks: 3, droppedShare: 0.3 });
  });

  it("drops skip/shortcut links, turns link-heavy paragraphs into lists, and measures raw metrics", () => {
    document.body.innerHTML = `
      <nav>
        <a href="#main-content">Skip to main content</a>
        <a href="#search">Search, alt, forward slash</a>
        <a href="/home">Home</a>
      </nav>
      <p><a href="/a">Alpha</a> | <a href="/b">Beta</a> | <a href="/c">Gamma</a></p>
      <img src="a.png" alt="Logo"><img src="b.png" alt="Banner">
      <form><button type="submit">Go</button></form>`;

    const { model } = buildPageModel(document);
    const nav = model.blocks.find((b) => b.type === "nav")!;
    expect(nav.links?.map((l) => l.label)).toEqual(["Home"]);

    const lists = model.blocks.filter((b) => b.type === "list");
    expect(lists).toHaveLength(1);
    expect(lists[0].links?.map((l) => l.label)).toEqual(["Alpha", "Beta", "Gamma"]);

    expect(model.rawMetrics).toMatchObject({
      rawLinks: 6,
      droppedLinks: 2,
      images: 2,
      forms: 1,
      buttons: 1,
    });
  });
});
