import type { Server } from "node:http";
import express from "express";
import { afterEach, expect, it, vi } from "vitest";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { createTencentAnimeService } from "../tencent/service";
import { createTencentStore } from "../tencent/store";
import { registerTencentAnimeRoutes } from "./tencent-anime";

let handle: DatabaseHandle;
let server: Server;
afterEach(async () => {
  if (server)
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  handle?.close();
});

it("validates category query and defaults old API clients to anime", async () => {
  handle = createDatabase(":memory:");
  const store = createTencentStore(handle.db);
  const at = "2026-11-30T00:00:00.000Z";
  for (const category of ["anime", "tv"] as const)
    store.boardSuccess(
      "hot",
      [{ id: `${category}001`, title: `作品${category}`, year: 2026, posterUrl: null, rank: 1, category }],
      at,
      "v1",
      category,
    );
  const source = { fetchBoard: vi.fn(), fetchWork: vi.fn() };
  const service = createTencentAnimeService({ database: handle.db, source, now: () => Date.parse(at) });
  const app = express();
  app.use(express.json());
  registerTencentAnimeRoutes(app, service);
  server = await new Promise<Server>((resolve) => {
    const started = app.listen(0, "127.0.0.1", () => resolve(started));
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("test_server_address_missing");
  const base = `http://127.0.0.1:${address.port}/api/tencent-anime`;
  const legacy = await fetch(base);
  expect(legacy.status).toBe(200);
  expect(legacy.headers.get("cache-control")).toBe("no-store");
  expect(await legacy.json()).toMatchObject({ category: "anime", items: [{ id: "anime001" }], total: 1 });
  const tv = await fetch(`${base}?category=tv`);
  expect(await tv.json()).toMatchObject({ category: "tv", items: [{ id: "tv001" }], total: 1 });
  const empty = await fetch(`${base}?category=documentary`);
  expect(await empty.json()).toMatchObject({ category: "documentary", items: [], total: 0 });
  const invalid = await fetch(`${base}?category=music`);
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toEqual({ error: "invalid_query" });
  const update = (id: string, category?: string) =>
    fetch(`${base}/${id}/match${category ? `?category=${category}` : ""}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "ignored" }),
    });
  expect((await update("tv001", "tv")).status).toBe(200);
  expect(store.get("tv001")?.binding.mode).toBe("ignored");
  expect((await update("tv001", "anime")).status).toBe(404);
  expect((await update("anime001", "music")).status).toBe(400);
  expect((await update("anime001")).status).toBe(200);
  expect(source.fetchBoard).not.toHaveBeenCalled();
  expect(source.fetchWork).not.toHaveBeenCalled();
});
