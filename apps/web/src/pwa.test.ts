import { SITE_BRAND_NAME } from "@emby-task-center/contracts/site-brand";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const srcDir = resolve(process.cwd(), "src");
const publicDir = resolve(process.cwd(), "public");

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose?: string;
}
interface Manifest {
  name: string;
  short_name: string;
  start_url: string;
  display: string;
  icons: ManifestIcon[];
}

describe("PWA support", () => {
  it("serves a valid web app manifest with installable icons", () => {
    const manifest = JSON.parse(readFileSync(resolve(publicDir, "manifest.json"), "utf8")) as Manifest;

    expect(manifest.name).toBe(SITE_BRAND_NAME);
    expect(manifest.short_name).toBe(SITE_BRAND_NAME);
    expect(manifest.start_url).toBe("/");
    expect(manifest.display).toBe("standalone");

    const pngIcons = manifest.icons.filter((icon) => icon.type === "image/png");
    expect(pngIcons.some((icon) => icon.sizes === "192x192")).toBe(true);
    expect(pngIcons.some((icon) => icon.sizes === "512x512")).toBe(true);
    expect(pngIcons.some((icon) => icon.purpose === "maskable")).toBe(true);
    for (const icon of pngIcons) {
      expect(existsSync(resolve(publicDir, icon.src.replace(/^\//, ""))), `${icon.src} should exist`).toBe(true);
    }
  });

  it("ships a service worker registered in production and linked from index.html", () => {
    expect(existsSync(resolve(publicDir, "sw.js"))).toBe(true);
    const sw = readFileSync(resolve(publicDir, "sw.js"), "utf8");
    expect(sw).toContain("skipWaiting");
    expect(sw).toContain("clients.claim");
    expect(sw).toContain('"/api/"');

    const main = readFileSync(resolve(srcDir, "main.ts"), "utf8");
    expect(main).toContain('navigator.serviceWorker.register("/sw.js")');

    const html = readFileSync(resolve(publicDir, "../index.html"), "utf8");
    expect(html).toContain(`<title>${SITE_BRAND_NAME}</title>`);
    expect(html).toContain(`name="apple-mobile-web-app-title" content="${SITE_BRAND_NAME}"`);
    expect(html).toContain('rel="manifest"');
    expect(html).toContain('href="/icons/icon-192.png"');
  });

  it("keeps the last working offline shell after a temporary server error or a non-HTML navigation", async () => {
    type NavigationEvent = {
      request: { method: string; mode: string; url: string };
      respondWith: (response: Promise<Response>) => void;
    };
    const handlers = new Map<string, (event: NavigationEvent) => void>();
    const cached = new Map<string, Response>();
    const origin = "http://localhost:3000";
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response("Application shell", { headers: { "content-type": "text/html; charset=utf-8" } }),
      )
      .mockResolvedValueOnce(
        new Response("Service unavailable", { status: 503, headers: { "content-type": "text/html" } }),
      )
      .mockRejectedValueOnce(new Error("Offline"))
      .mockResolvedValueOnce(Response.json({ status: "ok" }))
      .mockRejectedValueOnce(new Error("Offline"));
    runInNewContext(readFileSync(resolve(publicDir, "sw.js"), "utf8"), {
      URL,
      fetch,
      self: { location: { origin }, addEventListener: handlers.set.bind(handlers) },
      caches: {
        open: async () => ({ put: async (path: string, response: Response) => cached.set(path, response) }),
        match: async (path: string) => cached.get(path)?.clone(),
      },
    });

    function navigate(path: string) {
      return new Promise<Response>((resolve) => {
        handlers.get("fetch")!({
          request: { method: "GET", mode: "navigate", url: `${origin}${path}` },
          respondWith: resolve,
        });
      });
    }

    expect(await (await navigate("/login/follow")).text()).toBe("Application shell");
    expect((await navigate("/login/follow")).status).toBe(503);
    expect(await (await navigate("/login/follow")).text()).toBe("Application shell");
    expect(await (await navigate("/health")).json()).toEqual({ status: "ok" });
    expect(await (await navigate("/login/follow")).text()).toBe("Application shell");
  });
});
