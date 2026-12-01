import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { submissionUsers } from "@emby-task-center/database/schema";
import { writeSettings } from "../../settings/store";
import { createVirtualLibraryMarketService } from "../market-service";
import { createVirtualLibraryProxy, type VirtualLibraryProxy } from "../proxy";
import { createTencentSystemLibraryService } from "./service";
import { tencentSystemLibraryIds } from "./definitions";
import { updateTencentSystemLibrary } from "./store";
import { fakeSnapshots, fakeWork } from "./test-support";

const works = [
  fakeWork({
    id: "https://v/cid-anime",
    title: "动漫一",
    ranks: [{ category: "anime", rank: 1 }],
    match: { embyItemId: "series-anime" },
  }),
  fakeWork({
    id: "https://v/cid-tv",
    title: "电视剧一",
    ranks: [{ category: "tv", rank: 1 }],
    match: { embyItemId: "series-alice" },
  }),
  fakeWork({
    id: "https://v/cid-bob",
    title: "电视剧二",
    ranks: [{ category: "tv", rank: 2 }],
    match: { embyItemId: "series-bob" },
  }),
];

describe("tencent system libraries in the Emby reverse proxy", () => {
  const servers: Server[] = [];
  let database: DatabaseHandle;
  let proxy: VirtualLibraryProxy;
  let base: string;
  let hotId: string;
  let aliceId: number;
  const native = { Id: "native-a", Name: "Native", Type: "CollectionFolder" };
  const visibility: Record<string, Set<string>> = {
    alice: new Set(["series-anime", "series-alice"]),
  };
  const names: Record<string, string> = { "series-anime": "Zeta", "series-alice": "Alpha" };
  async function listen(server: Server) {
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }
  const get = (path: string, token = "alice-token") => fetch(base + path, { headers: { "x-emby-token": token } });
  async function items(path: string, token = "alice-token") {
    const response = await get(path, token);
    expect(response.status).toBe(200);
    const body = (await response.json()) as { Items: Array<{ Id: string }>; TotalRecordCount: number };
    return { ids: body.Items.map((item) => item.Id), total: body.TotalRecordCount };
  }
  beforeEach(async () => {
    database = createDatabase(":memory:");
    const now = new Date().toISOString();
    aliceId = database.db
      .insert(submissionUsers)
      .values({ email: "alice@test.example", embyUserId: "alice", createdAt: now, updatedAt: now })
      .returning()
      .get().id;
    database.db
      .insert(submissionUsers)
      .values({ email: "bob@test.example", embyUserId: "bob", createdAt: now, updatedAt: now })
      .run();
    const service = createTencentSystemLibraryService({
      database: database.db,
      readCatalog: (category) =>
        fakeSnapshots(works, { now: new Date().toISOString() }).find((snapshot) => snapshot.category === category)!,
    });
    service.ensureInitialized();
    await service.sync({ force: true });
    hotId = tencentSystemLibraryIds.get("tencent:hot")!;
    const market = createVirtualLibraryMarketService(database.db);
    market.subscribe(`member:${aliceId}`, hotId, true);
    const upstream = await listen(
      createServer((request, response) => {
        const url = new URL(request.url!, "http://fixture");
        const token = request.headers["x-emby-token"];
        const user = token === "bob-token" ? "bob" : "alice";
        response.setHeader("content-type", "application/json");
        if (request.method === "POST" && url.pathname === "/Users/AuthenticateByName") {
          request.resume();
          response.end(JSON.stringify({ AccessToken: String(token), User: { Id: user } }));
          return;
        }
        if (!["alice-token", "bob-token"].includes(String(token))) {
          response.writeHead(401).end();
          return;
        }
        if (/^\/Users\/[^/]+$/i.test(url.pathname)) {
          response.end(JSON.stringify({ Id: user, Configuration: {} }));
          return;
        }
        if (/\/Views\/?$/i.test(url.pathname)) {
          response.end(JSON.stringify({ Items: [native], TotalRecordCount: 1 }));
          return;
        }
        if (/\/HomeSections\/?$/i.test(url.pathname)) {
          response.end(JSON.stringify([]));
          return;
        }
        if (/^\/Videos\//i.test(url.pathname)) {
          response.end("unchanged-stream");
          return;
        }
        const ids = (url.searchParams.get("Ids") ?? "").split(",").filter(Boolean);
        const visible = visibility[user] ?? new Set<string>();
        // Emby 会按用户权限过滤；这里故意倒序返回以验证代理的派生排序。
        const items = ids
          .filter((id) => visible.has(id))
          .reverse()
          .map((Id) => ({ Id, Name: names[Id] ?? Id, Type: "Series", ProductionYear: 2025 }));
        response.end(JSON.stringify({ Items: items, TotalRecordCount: items.length }));
      }),
    );
    writeSettings(database.db, { "emby.baseUrl": upstream, "emby.apiKey": "fixture-key" });
    const reserve = createServer();
    base = await listen(reserve);
    await new Promise<void>((resolve) => reserve.close(() => resolve()));
    servers.splice(servers.indexOf(reserve), 1);
    proxy = createVirtualLibraryProxy({ database: database.db, appPort: 3000 });
    await proxy.configure({ enabled: true, upstream, port: Number(new URL(base).port) });
    for (const token of ["alice-token", "bob-token"])
      await await fetch(`${base}/Users/AuthenticateByName`, { method: "POST", headers: { "x-emby-token": token } })
        .then((response) => response.arrayBuffer())
        .then(() => undefined);
  });
  afterEach(async () => {
    await proxy?.close();
    for (const server of servers.splice(0)) {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    database?.close();
  });
  it("discovers an enabled system library and serves only the current account's playable Emby items in derived order", async () => {
    const views = await items("/Users/alice/Views");
    expect(views.total).toBe(2);
    // 新启用库沿用现有追加规则：原生库在前，订阅的系统库追加到末尾。
    expect(views.ids).toEqual([native.Id, hotId]);
    const detail = await get(`/Items/${hotId}`);
    expect(detail.status).toBe(200);
    const dto = (await detail.json()) as { Name: string; Type: string; CollectionType: null | string };
    expect(dto.Type).toBe("CollectionFolder");
    expect(dto.Name).toContain("热播榜");
    expect(dto.CollectionType).toBeNull();
    const content = await items(`/Users/alice/Items?ParentId=${hotId}&Recursive=true&IncludeItemTypes=Series`);
    expect(content.total).toBe(2);
    expect(content.ids).toEqual(["series-anime", "series-alice"]);
    const sorted = await items(
      `/Users/alice/Items?ParentId=${hotId}&Recursive=true&IncludeItemTypes=Series&SortBy=SortName&SortOrder=Ascending`,
    );
    expect(sorted.ids).toEqual(["series-alice", "series-anime"]);
    const bobContent = await get(`/Users/bob/Items?ParentId=${hotId}&Recursive=true`, "bob-token");
    expect(bobContent.status).toBe(404);
    expect(JSON.stringify(await bobContent.json())).toContain("virtual_library_not_found");
  });
  it("mixes the system library into the administrator default order and the personal order", async () => {
    const { createEmbyLibraryOrderStore } = await import("../../integrations/emby-library-order-store");
    const { readSettings } = await import("../../settings/store");
    const upstreamUrl = readSettings(database.db).values["emby.baseUrl"];
    createEmbyLibraryOrderStore(database.db).activate(upstreamUrl, upstreamUrl, [hotId], {});
    expect((await items("/Users/alice/Views")).ids).toEqual([hotId, native.Id]);
    const { createPersonalLibraryOrderService } = await import("../personal-library-order");
    createPersonalLibraryOrderService(database.db).write(upstreamUrl, "alice", [native.Id, hotId]);
    expect((await items("/Users/alice/Views")).ids).toEqual([native.Id, hotId]);
  });
  it("revokes discovery, details and direct parent queries after the subscription is closed or the library is unpublished", async () => {
    await items("/Users/alice/Views");
    createVirtualLibraryMarketService(database.db).subscribe(`member:${aliceId}`, hotId, false);
    expect((await get(`/Items/${hotId}`)).status).toBe(404);
    expect((await get(`/Users/alice/Items?ParentId=${hotId}`)).status).toBe(404);
    expect((await items("/Users/alice/Views")).ids).toEqual([native.Id]);
    createVirtualLibraryMarketService(database.db).subscribe(`member:${aliceId}`, hotId, true);
    await get(`/Items/${hotId}`);
    updateTencentSystemLibrary(database.db, hotId, { published: false });
    expect((await get(`/Items/${hotId}`)).status).toBe(404);
    expect((await items("/Users/alice/Views")).ids).toEqual([native.Id]);
    updateTencentSystemLibrary(database.db, hotId, { published: true });
    // 重新上架不恢复旧启用，需要用户再次手动启用。
    expect((await items("/Users/alice/Views")).ids).toEqual([native.Id]);
    expect((await get(`/Items/${hotId}`)).status).toBe(404);
    createVirtualLibraryMarketService(database.db).subscribe(`member:${aliceId}`, hotId, true);
    expect((await items("/Users/alice/Views")).ids).toEqual([native.Id, hotId]);
  });
  it("keeps playback requests untouched and never returns hidden member ids in lists", async () => {
    const content = await items(`/Users/alice/Items?ParentId=${hotId}&Recursive=true&IncludeItemTypes=Series`);
    expect(JSON.stringify(content.ids)).not.toContain("series-bob");
    const stream = await get("/Videos/movie/stream?Static=true");
    expect(await stream.text()).toBe("unchanged-stream");
  });
});
