// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import type { FieldInfo } from "../src/content/extract";
import { requestAiLayout, toLayoutPayload, validateLayoutResponse } from "../src/overlay/layout";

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
