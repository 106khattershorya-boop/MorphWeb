// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import type { PageModel } from "../src/content/pageModel";
import { buildDefaultPlan, hasUsefulBlocks, validatePlan } from "../src/redesign/plan";

const sampleModel: PageModel = {
  title: "Portal",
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

  it("detects when a page has useful non-form blocks", () => {
    expect(hasUsefulBlocks(sampleModel)).toBe(true);
    expect(hasUsefulBlocks({ title: "Form only", blocks: [{ id: "blk-0", type: "form", fields: [] }] })).toBe(
      false,
    );
  });
});

describe("validatePlan", () => {
  it("accepts a valid plan", () => {
    const plan = buildDefaultPlan(sampleModel);
    expect(validatePlan(plan, sampleModel)).toEqual(plan);
  });

  it("rejects unknown component names, unknown block ids, and duplicate block ids", () => {
    expect(
      validatePlan({ sections: [{ component: "bogus", blockIds: ["blk-0"] }] }, sampleModel),
    ).toBeNull();
    expect(
      validatePlan({ sections: [{ component: "hero", blockIds: ["blk-999"] }] }, sampleModel),
    ).toBeNull();
    expect(
      validatePlan(
        {
          sections: [
            { component: "hero", blockIds: ["blk-2"] },
            { component: "content", blockIds: ["blk-2"] },
          ],
        },
        sampleModel,
      ),
    ).toBeNull();
  });
});
