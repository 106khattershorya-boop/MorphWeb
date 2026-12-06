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
    throw new Error("Built content script bundle not found in extension/dist/assets. Run npm run build first.");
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

test("opens overlay on demo/portal.html without toolbar click, improves layout with mocked backend, fills, and submits", async ({
  page,
}) => {
  const server = await startStaticServer();
  const bundle = findContentBundle();

  try {
    await page.addInitScript(() => {
      (window as unknown as { chrome: unknown }).chrome = {
        runtime: {
          sendMessage: async (msg: { type?: string; fields?: Array<{ id: string }> }) => {
            if (msg?.type !== "MORPHWEB_LAYOUT") return { ok: false };
            return {
              ok: true,
              layout: {
                heading: "Student Portal",
                sections: [
                  { title: "Identity", fields: [{ id: "mw-0", label: "Full Name" }] },
                  {
                    title: "Academic Year",
                    fields: [
                      { id: "mw-1", label: "First Year" },
                      { id: "mw-2", label: "Second Year" },
                    ],
                  },
                  {
                    title: "Options",
                    fields: [
                      { id: "mw-3", label: "Need Hostel" },
                      { id: "mw-4", label: "Complete Registration" },
                    ],
                  },
                ],
              },
            };
          },
        },
      };
    });

    await page.goto(`${server.url}/demo/portal.html`);

    await page.evaluate(async (bundleUrl) => {
      const mod = await import(bundleUrl);
      mod.onExecute();
    }, `/dist/assets/${bundle}`);

    const overlay = page.locator("#morphweb-root");
    await expect(overlay.getByRole("dialog", { name: "MorphWeb form" })).toBeVisible();

    await overlay.getByRole("button", { name: "Improve with AI" }).click();
    await expect(overlay.getByRole("heading", { name: "Student Portal" })).toBeVisible();
    await expect(overlay.getByRole("heading", { name: "Identity" })).toBeVisible();

    await overlay.getByLabel("Full Name").fill("Ada Lovelace");
    await overlay.getByLabel("Second Year").check();
    await overlay.getByLabel("Need Hostel").check();
    await overlay.getByRole("button", { name: "Complete Registration" }).click();

    await expect(page.locator("#out")).toHaveText("n=Ada+Lovelace&y=2&h=on");

    const responseBox = overlay.getByRole("status", { name: "Response from the page" });
    await expect(responseBox).toBeVisible();
    await expect(responseBox).toContainText("n=Ada+Lovelace&y=2&h=on");

    await overlay.getByRole("button", { name: "Show original page" }).click();
    await expect(overlay).toHaveCount(0);
    await expect(page.locator('input[name="n"]')).toHaveValue("Ada Lovelace");
  } finally {
    await server.close();
  }
});
