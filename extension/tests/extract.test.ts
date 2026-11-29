// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { extractPage } from "../src/content/extract";

describe("extractPage", () => {
  it("describes fields, skips hidden ones, never copies typed values", () => {
    document.body.innerHTML = `
      <input type="hidden" name="csrf" value="token123">
      <label for="u">Roll Number</label><input id="u" required>
      <input type="password" name="pwd" value="secret">
      <input type="submit" value="Login">`;
    const { snapshot, registry } = extractPage(document);

    expect(snapshot.elements.map((e) => e.label)).toEqual(["Roll Number", "pwd", "Login"]);
    expect(snapshot.elements[0].required).toBe(true);
    expect(JSON.stringify(snapshot)).not.toMatch(/secret|token123/);
    expect(registry.get(snapshot.elements[0].id)).toBe(document.getElementById("u"));
  });
});

describe("labels", () => {
  const labels = (html: string) => {
    document.body.innerHTML = html;
    return extractPage(document).snapshot.elements.map((e) => e.label);
  };

  it("does not leak prefilled textarea text through a wrapping label", () => {
    expect(labels(`<label>Address <textarea>12 Private Road</textarea></label>`)).toEqual(["Address"]);
  });

  it("reads table-cell labels and image button alt text", () => {
    expect(
      labels(`<table><tr><td>Roll No</td><td><input name="r1"></td></tr></table>
              <button><img alt="Search"></button>`),
    ).toEqual(["Roll No", "Search"]);
  });
});

describe("field metadata and form grouping", () => {
  it("defaults missing or empty input type to text without changing other tags", () => {
    document.body.innerHTML = `
      <input name="a">
      <input type="" name="b">
      <input type="email" name="c">
      <select name="d"><option>One</option></select>
      <textarea name="e"></textarea>
      <button>Go</button>
      <a href="/home">Home</a>`;
    const { elements } = extractPage(document).snapshot;

    expect(elements.map((e) => [e.tag, e.type])).toEqual([
      ["input", "text"],
      ["input", "text"],
      ["input", "email"],
      ["select", ""],
      ["textarea", ""],
      ["button", ""],
      ["a", ""],
    ]);
  });

  it("tracks disabled including fieldset disabled, and readOnly only on input/textarea", () => {
    document.body.innerHTML = `
      <input name="a" disabled readonly>
      <fieldset disabled><input name="b"><button>Save</button></fieldset>
      <textarea name="c" readonly></textarea>
      <select name="d" readonly><option>One</option></select>
      <button readonly>Click</button>
      <a href="/next">Next</a>`;
    const { elements } = extractPage(document).snapshot;

    expect(elements.map((e) => ({ disabled: e.disabled, readOnly: e.readOnly }))).toEqual([
      { disabled: true, readOnly: true },
      { disabled: true, readOnly: false },
      { disabled: true, readOnly: false },
      { disabled: false, readOnly: true },
      { disabled: false, readOnly: false },
      { disabled: false, readOnly: false },
      { disabled: false, readOnly: false },
    ]);
  });

  it("assigns sequential formIds using .form and leaves standalone controls unset", () => {
    document.body.innerHTML = `
      <input name="standalone">
      <form><input name="first"><button>Submit 1</button></form>
      <form id="named-form"><input name="second"></form>
      <input name="linked" form="named-form">`;
    const { elements } = extractPage(document).snapshot;

    expect(elements.map((e) => e.formId)).toEqual([
      undefined,
      "form-0",
      "form-0",
      "form-1",
      "form-1",
    ]);
    expect("formId" in elements[0]).toBe(false);
  });
});