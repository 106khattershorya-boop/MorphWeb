// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { extractPage } from "../src/content/extract";
import {
  clickControl,
  getInitialFieldState,
  isControlChecked,
  syncCheckable,
  updateControlValue,
} from "../src/overlay/actions";

describe("updateControlValue", () => {
  it("updates input, textarea, and select via native setter and dispatches bubbling input and change events", () => {
    document.body.innerHTML = `
      <form>
        <input name="user">
        <textarea name="bio"></textarea>
        <select name="country">
          <option value="in">India</option>
          <option value="us">United States</option>
        </select>
      </form>`;
    const { snapshot, registry } = extractPage(document);
    const [inputInfo, textareaInfo, selectInfo] = snapshot.elements;

    const form = document.querySelector("form")!;
    const events: string[] = [];
    form.addEventListener("input", (e) => events.push(`input:${(e.target as Element).getAttribute("name")}`));
    form.addEventListener("change", (e) => events.push(`change:${(e.target as Element).getAttribute("name")}`));
    const onSubmit = vi.fn((e: Event) => e.preventDefault());
    form.addEventListener("submit", onSubmit);

    expect(updateControlValue(registry, inputInfo.id, "alice")).toEqual({ ok: true });
    expect(updateControlValue(registry, textareaInfo.id, "hello")).toEqual({ ok: true });
    expect(updateControlValue(registry, selectInfo.id, "United States")).toEqual({ ok: true });

    expect((document.querySelector('input[name="user"]') as HTMLInputElement).value).toBe("alice");
    expect((document.querySelector('textarea[name="bio"]') as HTMLTextAreaElement).value).toBe("hello");
    expect((document.querySelector('select[name="country"]') as HTMLSelectElement).value).toBe("us");
    expect(events).toEqual([
      "input:user",
      "change:user",
      "input:bio",
      "change:bio",
      "input:country",
      "change:country",
    ]);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("uses the native value setter even when an instance property shadows value", () => {
    document.body.innerHTML = `<input name="u">`;
    const { snapshot, registry } = extractPage(document);
    const input = document.querySelector("input")!;
    const instanceSet = vi.fn();
    Object.defineProperty(input, "value", {
      configurable: true,
      get: () => "shadowed",
      set: instanceSet,
    });

    expect(updateControlValue(registry, snapshot.elements[0].id, "bob")).toEqual({ ok: true });
    expect(instanceSet).not.toHaveBeenCalled();
    const nativeGet = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.get!;
    expect(nativeGet.call(input)).toBe("bob");
  });

  it("does nothing and returns a message when disabled, read-only, or removed from the page", () => {
    document.body.innerHTML = `
      <fieldset disabled><input name="dis" value="keep1"></fieldset>
      <input name="ro" readonly value="keep2">
      <textarea name="roArea" readonly>keep3</textarea>
      <input name="gone" value="keep4">`;
    const { snapshot, registry } = extractPage(document);
    const [disInfo, roInfo, roAreaInfo, goneInfo] = snapshot.elements;

    document.querySelector('input[name="gone"]')!.remove();

    const disRes = updateControlValue(registry, disInfo.id, "new");
    const roRes = updateControlValue(registry, roInfo.id, "new");
    const roAreaRes = updateControlValue(registry, roAreaInfo.id, "new");
    const goneRes = updateControlValue(registry, goneInfo.id, "new");

    expect(disRes).toEqual({ ok: false, message: "Control is disabled." });
    expect(roRes).toEqual({ ok: false, message: "Control is read-only." });
    expect(roAreaRes).toEqual({ ok: false, message: "Control is read-only." });
    expect(goneRes).toEqual({ ok: false, message: "Control is no longer on the page." });

    expect((document.querySelector('input[name="dis"]') as HTMLInputElement).value).toBe("keep1");
    expect((document.querySelector('input[name="ro"]') as HTMLInputElement).value).toBe("keep2");
    expect((document.querySelector('textarea[name="roArea"]') as HTMLTextAreaElement).value).toBe("keep3");
  });
});

describe("clickControl", () => {
  it("clicks the original button only when invoked", () => {
    document.body.innerHTML = `<form><button type="submit">Send</button></form>`;
    const { snapshot, registry } = extractPage(document);
    const button = document.querySelector("button")!;
    const onClick = vi.fn((e: Event) => e.preventDefault());
    button.addEventListener("click", onClick);

    expect(clickControl(registry, snapshot.elements[0].id)).toEqual({ ok: true });
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("does nothing and returns a message if the button is disabled or removed", () => {
    document.body.innerHTML = `
      <button disabled>Locked</button>
      <button>Removed</button>`;
    const { snapshot, registry } = extractPage(document);
    const [disabledBtn, removedBtn] = snapshot.elements;
    const lockedEl = document.querySelectorAll("button")[0];
    const removedEl = document.querySelectorAll("button")[1];
    const onLockedClick = vi.fn();
    const onRemovedClick = vi.fn();
    lockedEl.addEventListener("click", onLockedClick);
    removedEl.addEventListener("click", onRemovedClick);
    removedEl.remove();

    expect(clickControl(registry, disabledBtn.id)).toEqual({
      ok: false,
      message: "Control is disabled.",
    });
    expect(clickControl(registry, removedBtn.id)).toEqual({
      ok: false,
      message: "Control is no longer on the page.",
    });
    expect(onLockedClick).not.toHaveBeenCalled();
    expect(onRemovedClick).not.toHaveBeenCalled();
  });
});

describe("getInitialFieldState", () => {
  it("reads initial values and checked state without prefilling password or file", () => {
    document.body.innerHTML = `
      <form>
        <input name="n" value="Test Student">
        <input type="password" name="p" value="secret">
        <input type="file" name="f">
        <textarea name="bio">Hello</textarea>
        <select name="country">
          <option value="in">India</option>
          <option value="us" selected>United States</option>
        </select>
        <input type="radio" name="y" value="1" checked>
        <input type="checkbox" name="h">
      </form>`;
    const { snapshot, registry } = extractPage(document);
    const states = snapshot.elements.map((f) => getInitialFieldState(registry, f));

    expect(states).toEqual([
      { defaultValue: "Test Student" },
      {},
      { unsupported: true },
      { defaultValue: "Hello" },
      { defaultValue: "United States" },
      { defaultChecked: true, radioName: "mw-radio-form-0-y" },
      { defaultChecked: false, radioName: undefined },
    ]);
    expect(JSON.stringify(snapshot)).not.toMatch(/Test Student|secret|Hello/);
  });

  it("reflects current .value, .checked, and selected option after DOM mutations", () => {
    document.body.innerHTML = `
      <form>
        <input name="n" value="Initial">
        <input type="password" name="pw" value="initial-secret">
        <textarea name="bio">Old bio</textarea>
        <select name="country">
          <option value="in" selected>India</option>
          <option value="us">United States</option>
        </select>
        <input type="radio" name="y" value="1" checked>
        <input type="radio" name="y" value="2">
        <input type="checkbox" name="h">
      </form>`;

    (document.querySelector('input[name="n"]') as HTMLInputElement).value = "Edited";
    (document.querySelector('input[name="pw"]') as HTMLInputElement).value = "new-secret";
    (document.querySelector('textarea[name="bio"]') as HTMLTextAreaElement).value = "New bio";
    (document.querySelector('select[name="country"]') as HTMLSelectElement).value = "us";
    (document.querySelector('input[value="2"]') as HTMLInputElement).checked = true;
    (document.querySelector('input[name="h"]') as HTMLInputElement).checked = true;

    const { snapshot, registry } = extractPage(document);
    expect(snapshot.elements.map((f) => getInitialFieldState(registry, f))).toEqual([
      { defaultValue: "Edited" },
      {},
      { defaultValue: "New bio" },
      { defaultValue: "United States" },
      { defaultChecked: false, radioName: "mw-radio-form-0-y" },
      { defaultChecked: true, radioName: "mw-radio-form-0-y" },
      { defaultChecked: true, radioName: undefined },
    ]);
  });
});

describe("syncCheckable", () => {
  it("clicks the original checkbox or radio only when its checked state differs", () => {
    document.body.innerHTML = `
      <form>
        <input type="checkbox" name="h">
        <input type="radio" name="y" value="1" checked>
        <input type="radio" name="y" value="2">
      </form>`;
    const { snapshot, registry } = extractPage(document);
    const [cbInfo, r1Info, r2Info] = snapshot.elements;
    const cb = document.querySelector('input[name="h"]') as HTMLInputElement;
    const r1 = document.querySelector('input[value="1"]') as HTMLInputElement;
    const r2 = document.querySelector('input[value="2"]') as HTMLInputElement;

    const cbClicks = vi.fn();
    const r1Clicks = vi.fn();
    const r2Clicks = vi.fn();
    cb.addEventListener("click", cbClicks);
    r1.addEventListener("click", r1Clicks);
    r2.addEventListener("click", r2Clicks);

    // Same state -> no click
    expect(syncCheckable(registry, cbInfo.id, false)).toEqual({ ok: true });
    expect(cbClicks).not.toHaveBeenCalled();

    // Different state -> clicks original
    expect(syncCheckable(registry, cbInfo.id, true)).toEqual({ ok: true });
    expect(cbClicks).toHaveBeenCalledTimes(1);
    expect(cb.checked).toBe(true);

    // Already checked radio -> no click
    expect(syncCheckable(registry, r1Info.id, true)).toEqual({ ok: true });
    expect(r1Clicks).not.toHaveBeenCalled();

    // Unchecked radio -> clicks original and switches group
    expect(syncCheckable(registry, r2Info.id, true)).toEqual({ ok: true });
    expect(r2Clicks).toHaveBeenCalledTimes(1);
    expect(r2.checked).toBe(true);
    expect(r1.checked).toBe(false);
    expect(isControlChecked(registry, r2Info.id)).toBe(true);
    expect(isControlChecked(registry, r1Info.id)).toBe(false);
  });

  it("blocks disabled, removed, and file controls", () => {
    document.body.innerHTML = `
      <input type="checkbox" name="dis" disabled>
      <input type="checkbox" name="gone">
      <input type="file" name="f">`;
    const { snapshot, registry } = extractPage(document);
    const [disInfo, goneInfo, fileInfo] = snapshot.elements;
    document.querySelector('input[name="gone"]')!.remove();

    expect(syncCheckable(registry, disInfo.id, true)).toEqual({
      ok: false,
      message: "Control is disabled.",
    });
    expect(syncCheckable(registry, goneInfo.id, true)).toEqual({
      ok: false,
      message: "Control is no longer on the page.",
    });
    expect(updateControlValue(registry, fileInfo.id, "C:\\fake.txt")).toEqual({
      ok: false,
      message: "File inputs are not supported.",
    });
  });
});
