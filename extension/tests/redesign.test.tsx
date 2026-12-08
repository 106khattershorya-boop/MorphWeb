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
    expect(host.querySelector(".hero-intro")?.textContent).toContain("<script>alert(2)</script>");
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

  it("caps nav at 8 items with More menu, splits header subtitle, groups radios in fieldset, and pairs hero intro", () => {
    const navLinks = Array.from({ length: 10 }, (_, i) => `<a href="/p${i}">Link ${i}</a>`).join("");
    const { host } = mountRedesign(`
      <header>City Portal<br>Civic Services</header>
      <nav>${navLinks}</nav>
      <h1>Apply Now</h1>
      <p>Fill out this short form to submit your request.</p>
      <form>
        <input type="radio" name="speed" value="std" checked>
        <input type="radio" name="speed" value="exp">
      </form>`);

    expect(host.querySelector(".site-title")?.textContent).toBe("City Portal");
    expect(host.querySelector(".site-subtitle")?.textContent).toBe("Civic Services");
    expect(host.querySelectorAll(".nav-list .nav-link")).toHaveLength(8);
    expect(host.querySelector(".nav-more summary")?.textContent).toBe("More (2)");
    expect(host.querySelector(".hero-intro")?.textContent).toBe(
      "Fill out this short form to submit your request.",
    );
    expect(host.querySelector("fieldset.radio-group legend")?.textContent).toBe("Choose one");
  });

  it("avoids repeating notice label when text already starts with it, and renders card-avatar + section heading", () => {
    const { host } = mountRedesign(`
      <h1>Portal</h1>
      <marquee>URGENT NOTICE: Office closed tomorrow.</marquee>
      <h2>Quick Links</h2>
      <ul>
        <li><a href="/water">Water Bill</a></li>
        <li><a href="/tax">Property Tax</a></li>
      </ul>`);

    expect(host.querySelector(".notice-label")).toBeNull();
    expect(host.querySelector(".notice-strip")?.textContent).toContain("URGENT NOTICE: Office closed tomorrow.");
    expect(host.querySelector(".card-section .section-heading")?.textContent).toBe("Quick Links");
    expect(Array.from(host.querySelectorAll(".card-avatar")).map((el) => el.textContent)).toEqual(["W", "P"]);
  });
});
