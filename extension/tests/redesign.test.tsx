// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildPageModel } from "../src/content/pageModel";
import { buildDefaultPlan } from "../src/redesign/plan";
import { Redesign } from "../src/redesign/Redesign";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let cleanup: (() => void) | null = null;

afterEach(() => {
  cleanup?.();
  cleanup = null;
  document.body.innerHTML = "";
});

function mountRedesign(html: string) {
  const page = document.createElement("div");
  page.innerHTML = html;
  document.body.append(page);

  const { model, registry } = buildPageModel(document);
  const plan = buildDefaultPlan(model);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);

  function Wrapper() {
    const [visible, setVisible] = useState(true);
    return (
      <Redesign
        model={model}
        plan={plan}
        registry={registry}
        visible={visible}
        onToggleVisible={setVisible}
      />
    );
  }

  act(() => {
    root.render(<Wrapper />);
  });

  cleanup = () => {
    act(() => root.unmount());
    host.remove();
    page.remove();
  };

  return { page, host };
}

describe("Redesign", () => {
  it("maps link clicks to the original element through registry", () => {
    const { page, host } = mountRedesign(`
      <nav>
        <a href="#services">Services</a>
        <a href="#notices">Notices</a>
      </nav>
      <h1>Portal</h1>`);

    const origLink = page.querySelector('a[href="#services"]') as HTMLAnchorElement;
    const onClick = vi.fn((e: Event) => e.preventDefault());
    origLink.addEventListener("click", onClick);

    const redesignedLink = host.querySelector('nav a[href="#services"]') as HTMLAnchorElement;
    act(() => {
      redesignedLink.click();
    });

    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("hides on Show original without losing typed values including passwords, and restores on MorphWeb view", () => {
    const { host } = mountRedesign(`
      <h1>Apply</h1>
      <form>
        <input name="n">
        <input type="password" name="pw">
      </form>`);

    const textInput = host.querySelector('input[type="text"]') as HTMLInputElement;
    const pwInput = host.querySelector('input[type="password"]') as HTMLInputElement;
    textInput.value = "Ada";
    pwInput.value = "secret123";

    const showOrigBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "Show original",
    )!;
    act(() => {
      showOrigBtn.click();
    });

    expect((host.querySelector(".mw-shell") as HTMLElement).hidden).toBe(true);
    const fab = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "MorphWeb view",
    )!;
    expect(fab).toBeTruthy();

    act(() => {
      fab.click();
    });

    expect((host.querySelector(".mw-shell") as HTMLElement).hidden).toBe(false);
    expect((host.querySelector('input[type="text"]') as HTMLInputElement).value).toBe("Ada");
    expect((host.querySelector('input[type="password"]') as HTMLInputElement).value).toBe("secret123");
  });

  it("renders notices statically without marquee and never inserts page text as HTML", () => {
    const { host } = mountRedesign(`
      <marquee>Urgent update</marquee>
      <h1>&lt;img src=x onerror=alert(1)&gt;</h1>
      <p>&lt;script&gt;alert(2)&lt;/script&gt;</p>`);

    expect(host.querySelector("marquee")).toBeNull();
    expect(host.querySelector(".notice-strip")?.textContent).toContain("Urgent update");
    expect(host.querySelector("img")).toBeNull();
    expect(host.querySelector("script")).toBeNull();
    expect(host.querySelector("h1")?.textContent).toBe("<img src=x onerror=alert(1)>");
    expect(host.querySelector(".content-card")?.textContent).toContain("<script>alert(2)</script>");
  });

  it("includes skip link and working font size / high contrast controls", () => {
    const { host } = mountRedesign(`<h1>Title</h1><p>Body</p>`);
    expect(host.querySelector('a.skip-link[href="#mw-main"]')).not.toBeNull();

    const incBtn = host.querySelector('button[aria-label="Increase text size"]') as HTMLButtonElement;
    const hcBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "High contrast",
    )!;

    act(() => {
      incBtn.click();
      hcBtn.click();
    });

    const shell = host.querySelector(".mw-shell") as HTMLElement;
    expect(shell.style.getPropertyValue("--font-scale")).toBe("1.1");
    expect(shell.getAttribute("data-contrast")).toBe("high");
    expect(hcBtn.getAttribute("aria-pressed")).toBe("true");
  });
});
