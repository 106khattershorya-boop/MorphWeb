// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { extractPage, type FieldInfo } from "../src/content/extract";
import { Overlay } from "../src/overlay/Overlay";
import type { LayoutResult } from "../src/overlay/layout";
import { pickForm } from "../src/overlay/pickForm";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let cleanup: (() => void) | null = null;

afterEach(() => {
  cleanup?.();
  cleanup = null;
  document.body.innerHTML = "";
});

function mountOverlay(html: string, onImprove?: (fields: FieldInfo[]) => Promise<LayoutResult>) {
  const page = document.createElement("div");
  page.innerHTML = html;
  document.body.append(page);

  const { snapshot, registry } = extractPage(document);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);

  act(() => {
    root.render(
      <Overlay
        title={snapshot.title}
        fields={pickForm(snapshot.elements)}
        registry={registry}
        onClose={() => {}}
        onImprove={onImprove}
      />,
    );
  });

  cleanup = () => {
    act(() => root.unmount());
    host.remove();
    page.remove();
  };

  return { page, host, snapshot, registry };
}

describe("Overlay", () => {
  it("initializes controls from the page, groups radios with overlay names, and skips password/file prefill", () => {
    const { host } = mountOverlay(`
      <form>
        <input name="n" value="Test Student">
        <input type="password" name="pw" value="secret">
        <input type="file" name="doc">
        <select name="s">
          <option value="a">Alpha</option>
          <option value="b" selected>Beta</option>
        </select>
        <input type="radio" name="y" value="1" checked>
        <input type="radio" name="y" value="2">
        <input type="checkbox" name="h" checked>
      </form>`);

    const nameInput = host.querySelector('input[type="text"]') as HTMLInputElement;
    const pwInput = host.querySelector('input[type="password"]') as HTMLInputElement;
    const fileInput = host.querySelector('input[type="file"]') as HTMLInputElement;
    const select = host.querySelector("select") as HTMLSelectElement;
    const radios = Array.from(host.querySelectorAll('input[type="radio"]')) as HTMLInputElement[];
    const checkbox = host.querySelector('input[type="checkbox"]') as HTMLInputElement;

    expect(nameInput.value).toBe("Test Student");
    expect(pwInput.value).toBe("");
    expect(fileInput.disabled).toBe(true);
    expect(host.textContent).toContain("File inputs are not supported.");
    expect(select.value).toBe("Beta");
    expect(radios.map((r) => r.checked)).toEqual([true, false]);
    expect(radios[0].name).toBe("mw-radio-form-0-y");
    expect(radios[1].name).toBe("mw-radio-form-0-y");
    expect(checkbox.checked).toBe(true);
  });

  it("resyncs overlay checked state if the original page rejects a radio or checkbox change", () => {
    const { page, host } = mountOverlay(`
      <form>
        <input type="radio" name="y" value="1" checked>
        <input type="radio" name="y" value="2">
        <input type="checkbox" name="h">
      </form>`);

    const origR2 = page.querySelector('input[value="2"]') as HTMLInputElement;
    const origCb = page.querySelector('input[name="h"]') as HTMLInputElement;
    origR2.addEventListener("click", (e) => e.preventDefault());
    origCb.addEventListener("click", (e) => e.preventDefault());

    const overlayRadios = Array.from(host.querySelectorAll('input[type="radio"]')) as HTMLInputElement[];
    const overlayCb = host.querySelector('input[type="checkbox"]') as HTMLInputElement;

    act(() => {
      overlayRadios[1].click();
    });
    expect(overlayRadios.map((r) => r.checked)).toEqual([true, false]);

    act(() => {
      overlayCb.click();
    });
    expect(overlayCb.checked).toBe(false);
  });

  it("reverts overlay checkbox and shows status when original checkbox is removed", () => {
    const { page, host } = mountOverlay(`
      <form>
        <input type="checkbox" name="h">
      </form>`);

    page.querySelector('input[name="h"]')!.remove();
    const overlayCb = host.querySelector('input[type="checkbox"]') as HTMLInputElement;

    act(() => {
      overlayCb.click();
    });

    expect(overlayCb.checked).toBe(false);
    expect(host.querySelector('[role="status"]')?.textContent).toBe("Control is no longer on the page.");
  });

  it("shows live .value, .checked, and selection changed after HTML creation while keeping password unfilled", () => {
    const page = document.createElement("div");
    page.innerHTML = `
      <form>
        <input name="n" value="Initial">
        <input type="password" name="pw" value="initial-pw">
        <input type="file" name="doc">
        <textarea name="bio">Old</textarea>
        <select name="s">
          <option value="a" selected>Alpha</option>
          <option value="b">Beta</option>
        </select>
        <input type="radio" name="y" value="1" checked>
        <input type="radio" name="y" value="2">
        <input type="checkbox" name="h">
      </form>`;
    document.body.append(page);

    (page.querySelector('input[name="n"]') as HTMLInputElement).value = "Updated Name";
    (page.querySelector('input[name="pw"]') as HTMLInputElement).value = "typed-pw";
    (page.querySelector('textarea[name="bio"]') as HTMLTextAreaElement).value = "Updated Bio";
    (page.querySelector('select[name="s"]') as HTMLSelectElement).value = "b";
    (page.querySelector('input[value="2"]') as HTMLInputElement).checked = true;
    (page.querySelector('input[name="h"]') as HTMLInputElement).checked = true;

    const { snapshot, registry } = extractPage(document);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    act(() => {
      root.render(
        <Overlay
          title={snapshot.title}
          fields={pickForm(snapshot.elements)}
          registry={registry}
          onClose={() => {}}
        />,
      );
    });

    cleanup = () => {
      act(() => root.unmount());
      host.remove();
      page.remove();
    };

    expect((host.querySelector('input[type="text"]') as HTMLInputElement).value).toBe("Updated Name");
    expect((host.querySelector('input[type="password"]') as HTMLInputElement).value).toBe("");
    expect((host.querySelector('input[type="file"]') as HTMLInputElement).value).toBe("");
    expect((host.querySelector("textarea") as HTMLTextAreaElement).value).toBe("Updated Bio");
    expect((host.querySelector("select") as HTMLSelectElement).value).toBe("Beta");
    expect(
      Array.from(host.querySelectorAll('input[type="radio"]')).map((r) => (r as HTMLInputElement).checked),
    ).toEqual([false, true]);
    expect((host.querySelector('input[type="checkbox"]') as HTMLInputElement).checked).toBe(true);
  });

  it("clicks the original submit button when Enter is pressed in an overlay text input", () => {
    const { page, host } = mountOverlay(`
      <form>
        <input name="n" value="Alice">
        <button type="button">Cancel</button>
        <input type="submit" value="Register">
      </form>`);

    const origSubmit = page.querySelector('input[type="submit"]') as HTMLInputElement;
    const onClick = vi.fn((e: Event) => e.preventDefault());
    origSubmit.addEventListener("click", onClick);

    const overlayInput = host.querySelector('input[type="text"]') as HTMLInputElement;
    act(() => {
      overlayInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("improves layout only when clicked, regroups into sections, and preserves typed values including passwords", async () => {
    const onImprove = vi.fn(async (fields: FieldInfo[]): Promise<LayoutResult> => ({
      ok: true,
      layout: {
        heading: "Account Login",
        sections: [
          { title: "Credentials", fields: [{ id: fields[1].id, label: "Secret Password" }] },
          { title: "Identity", fields: [{ id: fields[0].id, label: "Student Name" }] },
        ],
      },
    }));

    const { host } = mountOverlay(
      `<form><input name="n"><input type="password" name="pw"></form>`,
      onImprove,
    );

    expect(onImprove).not.toHaveBeenCalled();

    const textInput = host.querySelector('input[type="text"]') as HTMLInputElement;
    const pwInput = host.querySelector('input[type="password"]') as HTMLInputElement;
    textInput.value = "Alice";
    pwInput.value = "hunter2";

    const improveBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "Improve with AI",
    )!;
    await act(async () => {
      improveBtn.click();
    });

    expect(onImprove).toHaveBeenCalledTimes(1);
    expect(host.querySelector("h1")?.textContent).toBe("Account Login");
    expect(Array.from(host.querySelectorAll("h2")).map((h) => h.textContent)).toEqual([
      "Credentials",
      "Identity",
    ]);
    expect((host.querySelector('input[type="text"]') as HTMLInputElement).value).toBe("Alice");
    expect((host.querySelector('input[type="password"]') as HTMLInputElement).value).toBe("hunter2");
  });

  it("keeps the current overlay and shows a short message when AI improvement fails", async () => {
    const onImprove = vi.fn(async (): Promise<LayoutResult> => ({
      ok: false,
      message: "AI layout request timed out.",
    }));

    const { host } = mountOverlay(`<form><input name="n" value="Alice"></form>`, onImprove);

    const improveBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "Improve with AI",
    )!;
    await act(async () => {
      improveBtn.click();
    });

    expect(host.querySelector('[role="status"]')?.textContent).toBe("AI layout request timed out.");
    expect((host.querySelector('input[type="text"]') as HTMLInputElement).value).toBe("Alice");
    expect(host.querySelectorAll("h2").length).toBe(0);
  });

  it("shows a clear message when no form is found or forms are inside iframes", () => {
    const empty = mountOverlay(`<p>Just text</p>`);
    expect(empty.host.textContent).toContain("No form found on this page.");
    expect(empty.host.querySelector("form")).toBeNull();
    cleanup?.();

    const withIframe = mountOverlay(`<iframe src="about:blank"></iframe>`);
    expect(withIframe.host.textContent).toContain("Forms inside iframes cannot be edited here.");
    expect(withIframe.host.querySelector("form")).toBeNull();
  });

  it("falls back to basic overlay with a short message when AI returns bad data, and ignores double clicks", async () => {
    let resolveAi!: (res: LayoutResult) => void;
    const onImprove = vi.fn(
      () =>
        new Promise<LayoutResult>((resolve) => {
          resolveAi = resolve;
        }),
    );

    const { host } = mountOverlay(`<form><input name="n" value="Alice"></form>`, onImprove);

    const improveBtn = Array.from(host.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Improve with AI"),
    )!;

    act(() => {
      improveBtn.click();
      improveBtn.click();
    });

    expect(onImprove).toHaveBeenCalledTimes(1);
    expect(improveBtn.disabled).toBe(true);
    expect(improveBtn.textContent).toContain("Improving...");

    await act(async () => {
      resolveAi({
        ok: true,
        layout: {
          heading: "Broken",
          sections: [{ title: "Bad", fields: [{ id: "unknown-id", label: "Oops" }] }],
        },
      });
    });

    expect(improveBtn.disabled).toBe(false);
    expect(host.querySelector('[role="status"]')?.textContent).toBe(
      "AI returned an invalid layout; showing basic form.",
    );
    expect(host.querySelectorAll("h2").length).toBe(0);
    expect((host.querySelector('input[type="text"]') as HTMLInputElement).value).toBe("Alice");

    const dismissBtn = host.querySelector('button[aria-label="Dismiss message"]') as HTMLButtonElement;
    act(() => {
      dismissBtn.click();
    });
    expect(host.querySelector('[role="status"]')).toBeNull();
  });

  it("marks required fields with an asterisk and shows Show original page button", () => {
    const { host } = mountOverlay(`<form><input name="n" required></form>`);
    expect(host.querySelector(".brand-tag")?.textContent).toBe("MorphWeb");
    expect(host.querySelector(".required")?.textContent).toBe("*");
    expect(
      Array.from(host.querySelectorAll("button")).some((b) => b.textContent === "Show original page"),
    ).toBe(true);
  });

  it("collects changed page text after submit, ignores overlay changes, and shows nothing when page does not change", async () => {
    const { page, host } = mountOverlay(`
      <form onsubmit="event.preventDefault(); document.getElementById('out').textContent = 'Submitted: ' + document.querySelector('input[name=n]').value;">
        <input name="n" value="Ada">
        <button type="submit">Send</button>
      </form>
      <p id="out"></p>`);

    host.id = "morphweb-root";
    const sendBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Send")!;

    await act(async () => {
      sendBtn.click();
      await Promise.resolve();
    });

    const box = host.querySelector('[role="status"][aria-label="Response from the page"]');
    expect(box).not.toBeNull();
    expect(box?.textContent).toContain("Submitted: Ada");
    expect(box?.textContent).not.toContain("MorphWeb");

    // If a subsequent submit makes no DOM changes, the box is cleared and stays hidden
    const form = page.querySelector("form")!;
    form.onsubmit = (e) => e.preventDefault();

    await act(async () => {
      sendBtn.click();
      await Promise.resolve();
    });

    expect(host.querySelector('[role="status"][aria-label="Response from the page"]')).toBeNull();
  });
});
