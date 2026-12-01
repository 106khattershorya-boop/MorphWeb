// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { extractPage } from "../src/content/extract";
import { clickControl, updateControlValue } from "../src/overlay/actions";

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
