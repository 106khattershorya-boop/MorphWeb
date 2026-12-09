import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { expect, test } from "@playwright/test";

const repoRoot = path.resolve(import.meta.dirname, "..", "..");
const distDir = path.join(repoRoot, "extension", "dist");
const demoDir = path.join(repoRoot, "demo");

function findContentBundle(): string {
  const assetsDir = path.join(distDir, "assets");
  const files = fs.readdirSync(assetsDir);
  const bundle = files.find(
    (f) =>
      f.endsWith(".js") &&
      !f.includes("loader") &&
      fs.readFileSync(path.join(assetsDir, f), "utf8").includes("onExecute"),
  );
  if (!bundle) {
    throw new Error("Built content script bundle not found in extension/dist/assets.");
  }
  return bundle;
}

function startStaticServer(): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || "/").split("?")[0];
      const base = reqPath.startsWith("/dist/") ? distDir : demoDir;
      const rel = reqPath.startsWith("/dist/")
        ? reqPath.slice("/dist/".length)
        : reqPath.replace(/^\/demo\//, "");
      const filePath = path.join(base, rel);

      if (!filePath.startsWith(base) || !fs.existsSync(filePath)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }

      const ext = path.extname(filePath);
      const mime =
        ext === ".js"
          ? "application/javascript"
          : ext === ".html"
            ? "text/html"
            : ext === ".css"
              ? "text/css"
              : "application/octet-stream";
      res.writeHead(200, { "Content-Type": mime });
      fs.createReadStream(filePath).pipe(res);
    });

    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

test("redesigns every demo/govt-portal page, navigates via links, and submits the application form", async ({
  page,
}) => {
  const server = await startStaticServer();
  const bundle = findContentBundle();

  const applyRedesign = async () => {
    await page.evaluate(async (bundleUrl) => {
      const mod = await import(bundleUrl);
      mod.onExecute();
    }, `/dist/assets/${bundle}`);
  };

  try {
    // 1. Home page
    await page.goto(`${server.url}/demo/govt-portal/index.html`);
    await applyRedesign();
    const root = page.locator("#morphweb-root");
    await expect(root.locator(".hero h1")).toHaveText("Welcome to the Citizen Portal");
    await expect(root.locator(".notice-strip")).toContainText("Water tax rebate window");
    await expect(root.locator(".notice-label")).toHaveCount(0);
    await expect(root.locator(".card-section .section-heading")).toHaveText("Quick Links");
    await expect(root.locator(".card-avatar").first()).toHaveText("W");

    // Click Services nav link (acts on original <a>)
    await root.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Services" }).click();
    await expect(page).toHaveURL(/\/demo\/govt-portal\/services\.html$/);

    // 2. Services page
    await applyRedesign();
    await expect(root.locator(".hero h1")).toHaveText("Available Online Services");
    await expect(root.locator(".card-grid")).toContainText("Birth Certificate Issuance");

    // Click Public Notices nav link
    await root.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Public Notices" }).click();
    await expect(page).toHaveURL(/\/demo\/govt-portal\/notices\.html$/);

    // 3. Notices page
    await applyRedesign();
    await expect(root.locator(".hero h1")).toHaveText("Recent Notices");
    await expect(root.locator("table thead")).toContainText("Notice No.");
    await expect(root.locator("table tbody")).toContainText("NOT-2026-01");

    // Click Apply Online nav link
    await root.getByRole("navigation", { name: "Primary navigation" }).getByRole("link", { name: "Apply Online" }).click();
    await expect(page).toHaveURL(/\/demo\/govt-portal\/apply\.html$/);

    // 4. Application form page
    await applyRedesign();
    await expect(root.locator(".hero h1")).toHaveText("Application Form");
    await expect(root.locator("fieldset.radio-group legend")).toHaveText("Choose one");
    await root.getByLabel(/Applicant Name/).fill("Meera Nair");
    await root.getByLabel(/Service Type/).selectOption("Water Connection");
    await root.getByLabel(/Express Processing/).check();
    await root.getByLabel(/I confirm details are accurate/).check();
    await root.getByRole("button", { name: "Submit Application" }).click();

    await expect(page.locator("#result")).toHaveText(
      "applicant=Meera+Nair&email=citizen%40demo-portal.example&service=water&speed=express&agree=on",
    );
    await expect(root.getByRole("status", { name: "Response from the page" })).toContainText(
      "applicant=Meera+Nair",
    );
  } finally {
    await server.close();
  }
});

test("portal home applies valid mocked /plan AI layout and falls back on invalid /plan response", async ({
  page,
}) => {
  const server = await startStaticServer();
  const bundle = findContentBundle();

  try {
    await page.addInitScript(() => {
      let callCount = 0;
      (window as unknown as { chrome: unknown }).chrome = {
        runtime: {
          sendMessage: async (msg: { type?: string; skeleton?: { blocks?: Array<{ id: string; type: string }> } }) => {
            if (msg?.type !== "MORPHWEB_PLAN") return { ok: false };
            callCount++;
            const blocks = msg.skeleton?.blocks ?? [];
            if (callCount === 1) {
              const header = blocks.find((b) => b.type === "header");
              const nav = blocks.find((b) => b.type === "nav");
              const heading = blocks.find((b) => b.type === "heading");
              const notice = blocks.find((b) => b.type === "notice");
              return {
                ok: true,
                plan: {
                  sections: [
                    ...(header && nav ? [{ component: "topbar", blockIds: [header.id, nav.id] }] : []),
                    ...(notice ? [{ component: "noticeStrip", blockIds: [notice.id] }] : []),
                    ...(heading ? [{ component: "hero", blockIds: [heading.id], variant: "wide" }] : []),
                  ],
                },
              };
            }
            // Invalid plan: dataTable on a notice block
            const notice = blocks.find((b) => b.type === "notice");
            return {
              ok: true,
              plan: {
                sections: [{ component: "dataTable", blockIds: [notice ? notice.id : "blk-0"] }],
              },
            };
          },
        },
      };
    });

    await page.goto(`${server.url}/demo/govt-portal/index.html`);
    await page.evaluate(async (bundleUrl) => {
      const mod = await import(bundleUrl);
      mod.onExecute();
    }, `/dist/assets/${bundle}`);

    const root = page.locator("#morphweb-root");
    await root.getByRole("button", { name: "Improve layout with AI" }).click();
    await expect(root.locator(".ai-badge")).toHaveText("AI layout");

    await root.getByRole("button", { name: "Use default layout" }).click();
    await expect(root.locator(".ai-badge")).toHaveCount(0);

    await root.getByRole("button", { name: "Improve layout with AI" }).click();
    await expect(root.locator(".ai-badge")).toHaveCount(0);
    await expect(root.getByRole("status")).toContainText("Received an invalid layout plan from AI.");
  } finally {
    await server.close();
  }
});
