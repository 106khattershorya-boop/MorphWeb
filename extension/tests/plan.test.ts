// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import applyHtml from "../../demo/govt-portal/apply.html?raw";
import indexHtml from "../../demo/govt-portal/index.html?raw";
import noticesHtml from "../../demo/govt-portal/notices.html?raw";
import servicesHtml from "../../demo/govt-portal/services.html?raw";
import { buildPageModel, type PageModel } from "../src/content/pageModel";
import { buildDefaultPlan, checkPlanCoverage, hasUsefulBlocks, scorePageQuality, validatePlan } from "../src/redesign/plan";

const sampleModel: PageModel = {
  title: "Portal",
  rawMetrics: {
    rawLinks: 2,
    droppedLinks: 0,
    droppedShare: 0,
    linkDensity: 0.2,
    longestLinkRunChars: 0,
    images: 0,
    forms: 1,
    buttons: 0,
  },
  blocks: [
    { id: "blk-0", type: "header", text: "Department" },
    { id: "blk-1", type: "nav", links: [{ id: "mw-0", label: "Home", href: "index.html" }] },
    { id: "blk-2", type: "heading", level: 1, text: "Welcome" },
    { id: "blk-3", type: "notice", text: "Deadline tomorrow" },
    {
      id: "blk-4",
      type: "list",
      items: ["Water"],
      links: [{ id: "mw-1", label: "Water", href: "services.html" }],
    },
    { id: "blk-5", type: "text", text: "Details here" },
    { id: "blk-6", type: "table", headers: ["No"], rows: [["1"]] },
    { id: "blk-7", type: "form", fields: [] },
    { id: "blk-8", type: "unknown", text: "frameset" },
    { id: "blk-9", type: "footer", text: "Copyright" },
  ],
};

describe("buildDefaultPlan", () => {
  it("maps every block type to the expected component in order", () => {
    const plan = buildDefaultPlan(sampleModel);
    expect(plan.sections).toEqual([
      { component: "topbar", blockIds: ["blk-0", "blk-1"] },
      { component: "hero", blockIds: ["blk-2"] },
      { component: "noticeStrip", blockIds: ["blk-3"] },
      { component: "cardGrid", blockIds: ["blk-4"] },
      { component: "content", blockIds: ["blk-5"] },
      { component: "dataTable", blockIds: ["blk-6"] },
      { component: "formCard", blockIds: ["blk-7"] },
      { component: "accordion", blockIds: ["blk-8"] },
      { component: "footer", blockIds: ["blk-9"] },
    ]);
  });

  it("pairs a non-hero heading directly before a link list into cardGrid", () => {
    const model: PageModel = {
      title: "Home",
      rawMetrics: {
        rawLinks: 2,
        droppedLinks: 0,
        droppedShare: 0,
        linkDensity: 0.2,
        longestLinkRunChars: 0,
        images: 0,
        forms: 0,
        buttons: 0,
      },
      blocks: [
        { id: "blk-0", type: "heading", level: 1, text: "Welcome" },
        { id: "blk-1", type: "heading", level: 2, text: "Quick Links" },
        {
          id: "blk-2",
          type: "list",
          items: ["Services"],
          links: [{ id: "mw-0", label: "Services", href: "services.html" }],
        },
      ],
    };
    expect(buildDefaultPlan(model).sections).toEqual([
      { component: "hero", blockIds: ["blk-0"] },
      { component: "cardGrid", blockIds: ["blk-1", "blk-2"] },
    ]);
  });

  it("detects when a page has useful non-form blocks", () => {
    expect(hasUsefulBlocks(sampleModel)).toBe(true);
    expect(
      hasUsefulBlocks({
        title: "Form only",
        rawMetrics: {
          rawLinks: 0,
          droppedLinks: 0,
          droppedShare: 0,
          linkDensity: 0,
          longestLinkRunChars: 0,
          images: 0,
          forms: 1,
          buttons: 0,
        },
        blocks: [{ id: "blk-0", type: "form", fields: [] }],
      }),
    ).toBe(false);
  });
});

describe("validatePlan", () => {
  it("accepts a valid plan and appends unmentioned blocks in default order", () => {
    const plan = buildDefaultPlan(sampleModel);
    expect(validatePlan(plan, sampleModel)).toEqual({
      template: "single",
      density: "comfortable",
      ...plan,
    });

    // Heading leading a cardGrid is accepted; unmentioned blocks are appended
    const partial = validatePlan(
      { sections: [{ component: "cardGrid", blockIds: ["blk-2", "blk-4"] }] },
      sampleModel,
    );
    expect(partial).not.toBeNull();
    expect(partial!.sections[0]).toEqual({ component: "cardGrid", blockIds: ["blk-2", "blk-4"] });
    expect(checkPlanCoverage(partial!, sampleModel)).toEqual({ ok: true, missingIds: [] });
  });

  it("preserves every block including blk-4 on demo/govt-portal/index.html when AI plan drops blk-4", () => {
    const doc = new DOMParser().parseFromString(indexHtml, "text/html");
    const { model } = buildPageModel(doc);
    const defaultPlan = buildDefaultPlan(model);
    const withoutBlk4 = defaultPlan.sections
      .map((s) => ({ ...s, blockIds: s.blockIds.filter((id) => id !== "blk-4") }))
      .filter((s) => s.blockIds.length > 0);

    const validated = validatePlan({ sections: withoutBlk4 }, model)!;
    expect(validated).not.toBeNull();
    expect(checkPlanCoverage(validated, model)).toEqual({ ok: true, missingIds: [] });
    expect(validated.sections.flatMap((s) => s.blockIds)).toContain("blk-4");
  });

  it("validates template, placement, density, and primaryLinkIds", () => {
    const valid = validatePlan(
      {
        template: "withSidebar",
        density: "compact",
        primaryLinkIds: ["mw-0", "mw-999", "mw-1", "mw-0"],
        sections: [
          { component: "hero", blockIds: ["blk-2"], placement: "main" },
          { component: "cardGrid", blockIds: ["blk-4"], variant: "cols-2", placement: "side" },
        ],
      },
      sampleModel,
    )!;
    expect(valid.template).toBe("withSidebar");
    expect(valid.density).toBe("compact");
    expect(valid.primaryLinkIds).toEqual(["mw-0", "mw-1"]);
    expect(valid.sections[1].placement).toBe("side");

    // side placement repaired to main if template !== withSidebar
    const repairedSide = validatePlan(
      {
        template: "dashboard",
        sections: [{ component: "hero", blockIds: ["blk-2"], placement: "side" }],
      },
      sampleModel,
    )!;
    expect(repairedSide.sections[0].placement).toBe("main");

    expect(
      validatePlan({ template: "unknownTemplate", sections: [{ component: "hero", blockIds: ["blk-2"] }] }, sampleModel),
    ).toBeNull();
    expect(
      validatePlan({ density: "tiny", sections: [{ component: "hero", blockIds: ["blk-2"] }] }, sampleModel),
    ).toBeNull();
  });

  it("drops bad sections while keeping good ones, and returns null if no valid sections remain", () => {
    const mixed = validatePlan(
      {
        sections: [
          { component: "dataTable", blockIds: ["blk-2"] }, // heading alone in dataTable -> dropped
          { component: "hero", blockIds: ["blk-2"] }, // valid
        ],
      },
      sampleModel,
    );
    expect(mixed).not.toBeNull();
    expect(mixed!.sections[0]).toEqual({ component: "hero", blockIds: ["blk-2"] });

    // No valid sections remain -> null
    expect(
      validatePlan({ sections: [{ component: "dataTable", blockIds: ["blk-2"] }] }, sampleModel),
    ).toBeNull();
  });

  it("rejects unknown component names, invalid variant, and extra fields", () => {
    expect(
      validatePlan({ sections: [{ component: "bogus", blockIds: ["blk-0"] }] }, sampleModel),
    ).toBeNull();
    expect(
      validatePlan({ sections: [{ component: "hero", blockIds: ["blk-999"] }] }, sampleModel),
    ).toBeNull();
    expect(
      validatePlan(
        { sections: [{ component: "cardGrid", blockIds: ["blk-4"], variant: "cols-9" }] },
        sampleModel,
      ),
    ).toBeNull();
    expect(
      validatePlan(
        { sections: [{ component: "hero", blockIds: ["blk-2"], extraText: "nope" }] },
        sampleModel,
      ),
    ).toBeNull();
  });

  it("repairs swapped text blocks back to original relative order while preserving placement", () => {
    const doc = new DOMParser().parseFromString(indexHtml, "text/html");
    const { model } = buildPageModel(doc);
    const repaired = validatePlan(
      {
        template: "withSidebar",
        sections: [
          { component: "hero", blockIds: ["blk-3"], placement: "main" },
          { component: "content", blockIds: ["blk-5"], placement: "main" },
          { component: "content", blockIds: ["blk-4"], placement: "side" },
        ],
      },
      model,
    )!;

    expect(repaired.sections[1]).toEqual({
      component: "content",
      blockIds: ["blk-4"],
      placement: "main",
    });
    expect(repaired.sections[2]).toEqual({
      component: "content",
      blockIds: ["blk-5"],
      placement: "side",
    });
  });
});

describe("scorePageQuality", () => {
  it("passes all demo/govt-portal pages", () => {
    for (const html of [indexHtml, servicesHtml, noticesHtml, applyHtml]) {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const { model } = buildPageModel(doc);
      const q = scorePageQuality(model);
      expect(q.ok).toBe(true);
      expect(q.score).toBeGreaterThanOrEqual(55);
    }
  });

  it("rejects a heavy shop-like page with hundreds of links, javascript:void links, and repeated language lists", () => {
    const langLinks = `<a href="?lang=en">English</a><a href="?lang=es">Spanish</a><a href="?lang=fr">French</a>`;
    const badLinks = Array.from(
      { length: 90 },
      (_, i) => `<a href="javascript:void(0)">javascript:void(${i})</a>`,
    ).join("");
    const okLinks = Array.from({ length: 40 }, (_, i) => `<a href="/p/${i}">Item ${i}</a>`).join("");
    const html = `
      <nav>${badLinks}${okLinks}</nav>
      <div>${langLinks}</div>
      <div>${langLinks}</div>
      <form><input name="q" placeholder="Search"></form>`;

    const doc = new DOMParser().parseFromString(html, "text/html");
    const { model } = buildPageModel(doc);
    const q = scorePageQuality(model);

    expect(q.ok).toBe(false);
    expect(q.reason).toBe("Simple form view: this page is too complex for the full redesign.");
  });

  it("rejects a ~300-link commercial shop home page with shortcuts, language lists, product tiles, and carousels", () => {
    const shortcuts = `
      <a href="#main">Skip to main content</a>
      <a href="#search">Search, alt, forward slash</a>
      <a href="#cart">Cart, shift, c</a>`;
    const langLinks = `<a href="?lang=en">English</a><a href="?lang=es">Español</a><a href="?lang=de">Deutsch</a>`;
    const tiles = Array.from(
      { length: 140 },
      (_, i) =>
        `<div class="tile"><a href="/dp/${i}"><img src="/img/${i}.jpg" alt="Product ${i}">Product ${i}</a><button type="button">Add</button></div>`,
    ).join("");
    const carouselLinks = Array.from(
      { length: 150 },
      (_, i) => `<a href="/deal/${i}">Deal ${i}</a>`,
    ).join("");
    const html = `
      <header>${shortcuts}${langLinks}</header>
      <nav>${carouselLinks}</nav>
      <main>
        <form><input name="q" placeholder="Search store"><button type="submit">Go</button></form>
        <div class="carousel">${tiles}</div>
      </main>
      <footer>${langLinks}</footer>`;

    const doc = new DOMParser().parseFromString(html, "text/html");
    const { model } = buildPageModel(doc);
    const q = scorePageQuality(model);

    expect(model.rawMetrics.rawLinks).toBeGreaterThanOrEqual(290);
    expect(q.ok).toBe(false);
    expect(q.score).toBeLessThan(60);
    expect(q.reason).toBe("Simple form view: this page is too complex for the full redesign.");
  });
});
