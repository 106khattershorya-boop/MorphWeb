// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import type { FieldInfo } from "../src/content/extract";
import { buildPageModel } from "../src/content/pageModel";
import {
  requestAiLayout,
  requestAiPlan,
  toLayoutPayload,
  validateLayoutResponse,
} from "../src/overlay/layout";

const sampleFields: FieldInfo[] = [
  {
    id: "mw-0",
    tag: "input",
    type: "text",
    label: "n",
    required: true,
    disabled: false,
    readOnly: false,
    formId: "form-0",
  },
  {
    id: "mw-1",
    tag: "select",
    type: "",
    label: "s",
    required: false,
    disabled: false,
    readOnly: false,
    formId: "form-0",
    options: ["A", "B"],
  },
];

describe("toLayoutPayload", () => {
  it("keeps only id, tag, type, label, and required", () => {
    expect(toLayoutPayload(sampleFields)).toEqual([
      { id: "mw-0", tag: "input", type: "text", label: "n", required: true },
      { id: "mw-1", tag: "select", type: "", label: "s", required: false },
    ]);
  });
});

describe("validateLayoutResponse", () => {
  const ids = ["mw-0", "mw-1"];

  it("accepts a valid layout where every id appears once", () => {
    const valid = {
      heading: "Profile",
      sections: [
        { title: "Basic", fields: [{ id: "mw-0", label: "Name" }] },
        { title: "Choice", fields: [{ id: "mw-1", label: "Option" }] },
      ],
    };
    expect(validateLayoutResponse(valid, ids)).toEqual(valid);
  });

  it("rejects missing, duplicate, or unknown ids", () => {
    expect(
      validateLayoutResponse(
        { heading: "H", sections: [{ title: "S", fields: [{ id: "mw-0", label: "Name" }] }] },
        ids,
      ),
    ).toBeNull();

    expect(
      validateLayoutResponse(
        {
          heading: "H",
          sections: [
            {
              title: "S",
              fields: [
                { id: "mw-0", label: "Name" },
                { id: "mw-0", label: "Dup" },
              ],
            },
          ],
        },
        ids,
      ),
    ).toBeNull();

    expect(
      validateLayoutResponse(
        {
          heading: "H",
          sections: [
            {
              title: "S",
              fields: [
                { id: "mw-0", label: "Name" },
                { id: "mw-99", label: "Unknown" },
              ],
            },
          ],
        },
        ids,
      ),
    ).toBeNull();
  });
});

describe("requestAiLayout", () => {
  it("messages the background worker and validates the response", async () => {
    const sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      layout: {
        heading: "Improved",
        sections: [
          {
            title: "Main",
            fields: [
              { id: "mw-0", label: "Full Name" },
              { id: "mw-1", label: "Pick One" },
            ],
          },
        ],
      },
    });
    (globalThis as unknown as { chrome: unknown }).chrome = { runtime: { sendMessage } };

    const res = await requestAiLayout(sampleFields);
    expect(sendMessage).toHaveBeenCalledWith({
      type: "MORPHWEB_LAYOUT",
      fields: toLayoutPayload(sampleFields),
    });
    expect(res).toEqual({
      ok: true,
      layout: {
        heading: "Improved",
        sections: [
          {
            title: "Main",
            fields: [
              { id: "mw-0", label: "Full Name" },
              { id: "mw-1", label: "Pick One" },
            ],
          },
        ],
      },
    });
  });

  it("returns an error message if background fails or returns invalid layout", async () => {
    const sendMessage = vi.fn().mockResolvedValue({ ok: false, error: "AI layout request timed out." });
    (globalThis as unknown as { chrome: unknown }).chrome = { runtime: { sendMessage } };
    expect(await requestAiLayout(sampleFields)).toEqual({
      ok: false,
      message: "AI layout request timed out.",
    });

    sendMessage.mockResolvedValue({ ok: true, layout: { heading: "Bad", sections: [] } });
    expect(await requestAiLayout(sampleFields)).toEqual({
      ok: false,
      message: "Received an invalid layout from AI.",
    });
  });
});

describe("requestAiPlan", () => {
  it("sends only skeleton data without paragraph text, table cells, or URLs, and validates response", async () => {
    document.body.innerHTML = `
      <nav><a href="https://secret.example/path?token=123">Home</a><a href="/about">About</a></nav>
      <h1>Portal Heading</h1>
      <p>Sensitive paragraph body text that must never be sent</p>
      <table><thead><tr><th>Col</th></tr></thead><tbody><tr><td>Secret cell data</td></tr></tbody></table>`;

    const { model } = buildPageModel(document);
    const sendMessage = vi.fn().mockResolvedValue({
      ok: true,
      plan: {
        sections: [
          { component: "topbar", blockIds: [model.blocks[0].id], variant: "compact" },
          { component: "hero", blockIds: [model.blocks[1].id] },
          { component: "content", blockIds: [model.blocks[2].id] },
          { component: "dataTable", blockIds: [model.blocks[3].id] },
        ],
      },
    });
    (globalThis as unknown as { chrome: unknown }).chrome = { runtime: { sendMessage } };

    const res = await requestAiPlan(model);
    expect(res.ok).toBe(true);

    const sentPayload = sendMessage.mock.calls[0][0] as { skeleton: Record<string, unknown> };
    expect("title" in sentPayload.skeleton).toBe(false);

    const sentJson = JSON.stringify(sentPayload);
    expect(sentJson).not.toContain("Sensitive paragraph body text");
    expect(sentJson).not.toContain("Secret cell data");
    expect(sentJson).not.toContain("https://secret.example");
    expect(sentJson).not.toContain("?token=123");
  });

  it("returns an error when background fails or plan is invalid", async () => {
    document.body.innerHTML = `<h1>Title</h1><p>Body</p>`;
    const { model } = buildPageModel(document);
    const sendMessage = vi.fn().mockResolvedValue({ ok: false, error: "AI plan request timed out." });
    (globalThis as unknown as { chrome: unknown }).chrome = { runtime: { sendMessage } };

    expect(await requestAiPlan(model)).toEqual({
      ok: false,
      message: "AI plan request timed out.",
    });

    sendMessage.mockResolvedValue({
      ok: true,
      plan: { sections: [{ component: "dataTable", blockIds: [model.blocks[0].id] }] },
    });
    expect(await requestAiPlan(model)).toEqual({
      ok: false,
      message: "Received an invalid layout plan from AI.",
    });
  });
});
