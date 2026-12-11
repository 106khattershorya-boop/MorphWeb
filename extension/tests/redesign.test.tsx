// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import applyHtml from "../../demo/govt-portal/apply.html?raw";
import indexHtml from "../../demo/govt-portal/index.html?raw";
import noticesHtml from "../../demo/govt-portal/notices.html?raw";
import servicesHtml from "../../demo/govt-portal/services.html?raw";
import { buildPageModel, type PageModel } from "../src/content/pageModel";
import type { PlanResult } from "../src/overlay/layout";
import { buildDefaultPlan } from "../src/redesign/plan";
import { Redesign } from "../src/redesign/Redesign";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let cleanup: (() => void) | null = null;

afterEach(() => {
  cleanup?.();
  cleanup = null;
  document.body.innerHTML = "";
});

function mountRedesign(html: string, onImprovePlan?: (model: PageModel) => Promise<PlanResult>) {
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
        onImprovePlan={onImprovePlan}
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

  it("improves layout with AI only when clicked, allows reverting to default, and falls back on error", async () => {
    const onImprovePlan = vi
      .fn<(model: PageModel) => Promise<PlanResult>>()
      .mockResolvedValueOnce({
        ok: true,
        plan: {
          sections: [
            { component: "noticeStrip", blockIds: ["blk-1"] },
            { component: "hero", blockIds: ["blk-0"], variant: "wide" },
          ],
        },
      })
      .mockResolvedValueOnce({
        ok: false,
        message: "AI plan request timed out.",
      });

    const { host } = mountRedesign(`<h1>Portal</h1><marquee>Notice text</marquee>`, onImprovePlan);

    expect(onImprovePlan).not.toHaveBeenCalled();
    expect(host.querySelector(".ai-badge")).toBeNull();
    expect(host.querySelector(".toolbar-note")?.textContent).toBe(
      "Sends menu labels and headings, not page text.",
    );

    const improveBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "Improve layout with AI",
    )!;
    await act(async () => {
      improveBtn.click();
    });

    expect(onImprovePlan).toHaveBeenCalledTimes(1);
    expect(host.querySelector(".ai-badge")?.textContent).toBe("AI layout");

    const defaultBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "Use default layout",
    )!;
    await act(async () => {
      defaultBtn.click();
    });
    expect(host.querySelector(".ai-badge")).toBeNull();

    // Second click fails -> keeps default plan and shows status message
    await act(async () => {
      improveBtn.click();
    });
    expect(host.querySelector(".ai-badge")).toBeNull();
    expect(host.querySelector('[role="status"]')?.textContent).toBe("AI plan request timed out.");
  });

  it("renders withSidebar template, compact density, primaryLinkIds mapped to original links, and keeps blk-4 on portal home", async () => {
    const doc = new DOMParser().parseFromString(indexHtml, "text/html");
    document.body.innerHTML = doc.body.innerHTML;
    document.title = doc.title;

    const { model, registry } = buildPageModel(document);
    const defaultPlan = buildDefaultPlan(model);
    const navLinkIds = model.blocks.find((b) => b.type === "nav")!.links!.map((l) => l.id);

    const onImprovePlan = vi.fn(async (): Promise<PlanResult> => ({
      ok: true,
      plan: {
        template: "withSidebar",
        density: "compact",
        primaryLinkIds: [navLinkIds[1], navLinkIds[3]],
        sections: [
          { component: "topbar", blockIds: ["blk-0", "blk-1"], placement: "main" },
          { component: "noticeStrip", blockIds: ["blk-2"], placement: "main" },
          { component: "hero", blockIds: ["blk-3"], placement: "main" },
          // Deliberately omit blk-4 to verify coverage invariant restores it
          { component: "content", blockIds: ["blk-5"], placement: "side" },
          { component: "cardGrid", blockIds: ["blk-6", "blk-7"], variant: "cols-2", placement: "side" },
          { component: "footer", blockIds: ["blk-8"], placement: "main" },
        ],
      },
    }));

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    function Wrapper() {
      const [visible, setVisible] = useState(true);
      return (
        <Redesign
          model={model}
          plan={defaultPlan}
          registry={registry}
          visible={visible}
          onToggleVisible={setVisible}
          onImprovePlan={onImprovePlan}
        />
      );
    }
    act(() => root.render(<Wrapper />));
    cleanup = () => {
      act(() => root.unmount());
      host.remove();
    };

    const improveBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "Improve layout with AI",
    )!;
    await act(async () => {
      improveBtn.click();
    });

    const shell = host.querySelector(".mw-shell") as HTMLElement;
    expect(shell.getAttribute("data-template")).toBe("withSidebar");
    expect(shell.getAttribute("data-density")).toBe("compact");
    expect(host.querySelector("main.layout-with-sidebar")).not.toBeNull();
    expect(host.querySelector("aside.side-col")).not.toBeNull();
    expect(host.textContent).toContain("Residents can browse municipal services");

    const servicesOrig = document.querySelector('a[href="services.html"]') as HTMLAnchorElement;
    const servicesSpy = vi.fn((e: Event) => e.preventDefault());
    servicesOrig.addEventListener("click", servicesSpy);

    const heroBtns = Array.from(host.querySelectorAll(".hero-btn")) as HTMLAnchorElement[];
    expect(heroBtns.map((b) => b.textContent)).toEqual(["Services", "Apply Online"]);
    act(() => {
      heroBtns[0].click();
    });
    expect(servicesSpy).toHaveBeenCalledTimes(1);
  });

  it("renders dashboard template class when AI returns dashboard", async () => {
    const onImprovePlan = vi.fn(async (): Promise<PlanResult> => ({
      ok: true,
      plan: {
        template: "dashboard",
        sections: [
          { component: "hero", blockIds: ["blk-0"] },
          { component: "cardGrid", blockIds: ["blk-1"], variant: "cols-3" },
        ],
      },
    }));
    const { host } = mountRedesign(
      `<h1>Dashboard</h1><ul><li><a href="/a">Service A</a></li></ul>`,
      onImprovePlan,
    );
    const improveBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "Improve layout with AI",
    )!;
    await act(async () => {
      improveBtn.click();
    });
    expect(host.querySelector("main.layout-dashboard")).not.toBeNull();
    expect(host.querySelector(".card-grid")?.getAttribute("data-variant")).toBe("cols-3");
  });

  it("keeps blk-4 as hero intro and blk-5 in sidebar even when AI places blk-5 right after hero", async () => {
    const doc = new DOMParser().parseFromString(indexHtml, "text/html");
    document.body.innerHTML = doc.body.innerHTML;
    document.title = doc.title;

    const { model, registry } = buildPageModel(document);
    const defaultPlan = buildDefaultPlan(model);
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    // Plan puts blk-5 immediately after hero (and even swaps blk-4 to side/omits it)
    const onImprovePlan = vi.fn(async (): Promise<PlanResult> => ({
      ok: true,
      plan: {
        template: "withSidebar",
        sections: [
          { component: "topbar", blockIds: ["blk-0", "blk-1"], placement: "main" },
          { component: "noticeStrip", blockIds: ["blk-2"], placement: "main" },
          { component: "hero", blockIds: ["blk-3"], placement: "main" },
          { component: "content", blockIds: ["blk-5"], placement: "side" },
          { component: "cardGrid", blockIds: ["blk-6", "blk-7"], placement: "side" },
          { component: "footer", blockIds: ["blk-8"], placement: "main" },
        ],
      },
    }));

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    function Wrapper() {
      const [visible, setVisible] = useState(true);
      return (
        <Redesign
          model={model}
          plan={defaultPlan}
          registry={registry}
          visible={visible}
          onToggleVisible={setVisible}
          onImprovePlan={onImprovePlan}
        />
      );
    }
    act(() => root.render(<Wrapper />));
    cleanup = () => {
      act(() => root.unmount());
      host.remove();
      logSpy.mockRestore();
    };

    const improveBtn = Array.from(host.querySelectorAll("button")).find(
      (b) => b.textContent === "Improve layout with AI",
    )!;
    await act(async () => {
      improveBtn.click();
    });

    expect(host.querySelector(".hero-intro")?.textContent).toContain(
      "Residents can browse municipal services",
    );
    expect(host.textContent).toContain("For assistance, write to");
    expect(logSpy).toHaveBeenCalledWith(
      "[MorphWeb] applied plan:",
      expect.objectContaining({ template: "withSidebar" }),
    );
  });

  it("renders all text blocks, headings, notices, list items, and nav links across all 4 govt-portal pages and multiple plans", async () => {
    for (const html of [indexHtml, servicesHtml, noticesHtml, applyHtml]) {
      const doc = new DOMParser().parseFromString(html, "text/html");
      document.body.innerHTML = doc.body.innerHTML;
      document.title = doc.title;

      const { model, registry } = buildPageModel(document);
      const defaultPlan = buildDefaultPlan(model);
      const madeUpPlans: PlanResult[] = [
        { ok: true, plan: { ...defaultPlan, template: "dashboard", density: "compact" } },
        {
          ok: true,
          plan: {
            template: "withSidebar",
            sections: defaultPlan.sections.map((s) =>
              s.component === "cardGrid" ? { ...s, placement: "side", variant: "cols-2" } : s,
            ),
          },
        },
      ];

      for (const nextPlan of madeUpPlans) {
        const host = document.createElement("div");
        document.body.append(host);
        const root = createRoot(host);
        function Wrapper() {
          const [visible, setVisible] = useState(true);
          return (
            <Redesign
              model={model}
              plan={defaultPlan}
              registry={registry}
              visible={visible}
              onToggleVisible={setVisible}
              onImprovePlan={async () => nextPlan}
            />
          );
        }
        act(() => root.render(<Wrapper />));
        const improveBtn = Array.from(host.querySelectorAll("button")).find(
          (b) => b.textContent === "Improve layout with AI",
        )!;
        await act(async () => {
          improveBtn.click();
        });

        for (const b of model.blocks) {
          if (b.text && (b.type === "text" || b.type === "notice" || b.type === "heading")) {
            expect(host.textContent).toContain(b.text);
          }
          for (const item of b.items ?? []) {
            expect(host.textContent).toContain(item);
          }
          for (const link of b.links ?? []) {
            expect(host.textContent).toContain(link.label);
          }
        }

        act(() => root.unmount());
        host.remove();
      }
    }
  });
});
