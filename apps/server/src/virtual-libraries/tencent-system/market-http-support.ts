import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { submissionUsers } from "@emby-task-center/database/schema";
import type { Express } from "express";
import { createApp } from "../../app";
import { staticCredentialVerifier } from "../../auth/test-session";
import { createLibraryService } from "../../library/service";
import { writeSettings } from "../../settings/store";
import { loginAsMember } from "../../test-support/member-login";
import type { TencentAnimeWork } from "./types";
import { fakeSnapshots, fakeWork } from "./test-support";
import { createTencentSystemLibraryService } from "./service";
import { tencentSystemLibraryIds } from "./definitions";

export const fixturePng = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l7sAAAAASUVORK5CYII=",
  "base64",
);

export function defaultWorks(): TencentAnimeWork[] {
  return [
    fakeWork({
      id: "https://v/cid-alice",
      title: "爱丽丝专属",
      ranks: [{ category: "tv", rank: 1 }],
      match: { embyItemId: "emby-alice-series" },
    }),
    fakeWork({
      id: "https://v/cid-bob",
      title: "鲍勃专属",
      ranks: [{ category: "tv", rank: 2 }],
      match: { embyItemId: "emby-bob-series" },
    }),
    fakeWork({
      id: "https://v/cid-anime",
      title: "动漫作品",
      ranks: [{ category: "anime", rank: 1 }],
      match: { embyItemId: "emby-anime-series" },
    }),
    fakeWork({
      id: "https://v/cid-movie",
      title: "电影作品",
      category: "movie",
      ranks: [{ category: "movie", rank: 1 }],
      feature: true,
      episodes: [],
      match: { targetType: "movie", embyItemId: "emby-movie", season: null },
      availability: { localEpisodeNumbers: [1] },
    }),
  ];
}

export interface TencentHttpFixture {
  database: DatabaseHandle;
  app: Express;
  base: string;
  service: ReturnType<typeof createTencentSystemLibraryService>;
  visible: Map<string, Set<string>>;
  hotId: string;
  risingId: string;
  aliceCookie: () => Promise<string>;
  bobCookie: () => Promise<string>;
  adminCookie: () => Promise<string>;
  close: () => Promise<void>;
}

export async function startTencentMarketFixture(
  works: TencentAnimeWork[] = defaultWorks(),
): Promise<TencentHttpFixture> {
  const servers: Server[] = [];
  const database = createDatabase(":memory:");
  const now = new Date().toISOString();
  for (const [email, embyUserId] of [
    ["alice@test.example", "alice"],
    ["bob@test.example", "bob"],
  ])
    database.db.insert(submissionUsers).values({ email, embyUserId, createdAt: now, updatedAt: now }).run();
  const visible = new Map<string, Set<string>>([
    ["alice", new Set(["emby-alice-series", "emby-anime-series", "emby-movie"])],
    ["bob", new Set(["emby-bob-series"])],
  ]);
  const upstream = createServer((request, response) => {
    const url = new URL(request.url!, "http://fixture");
    response.setHeader("content-type", "application/json");
    if (request.method === "POST" && url.pathname === "/Users/AuthenticateByName") {
      request.resume();
      response.end(JSON.stringify({ AccessToken: "token", User: { Id: "alice" } }));
      return;
    }
    const viewer = /^\/Users\/([^/]+)\//i.exec(url.pathname)?.[1];
    if (viewer) {
      const allowed = visible.get(decodeURIComponent(viewer)) ?? new Set<string>();
      if (/\/Views\/?$/i.test(url.pathname)) {
        response.end(
          JSON.stringify({
            Items: [{ Id: "native-a", Name: "Native A", Type: "CollectionFolder" }],
            TotalRecordCount: 1,
          }),
        );
        return;
      }
      if (/^\/Users\/[^/]+\/?$/i.test(url.pathname)) {
        response.end(JSON.stringify({ Id: decodeURIComponent(viewer), Configuration: {} }));
        return;
      }
      const ids = (url.searchParams.get("Ids") ?? "").split(",").filter(Boolean);
      const items = ids
        .filter((id) => allowed.has(id))
        .map((Id) => ({ Id, Name: Id, Type: Id.includes("movie") ? "Movie" : "Series", ProductionYear: 2025 }));
      response.end(JSON.stringify({ Items: items, TotalRecordCount: items.length }));
      return;
    }
    if (/^\/emby\/Items\/[^/]+\/Images\/Primary/i.test(url.pathname)) {
      response.setHeader("content-type", "image/png");
      response.end(fixturePng);
      return;
    }
    response.writeHead(404).end();
  });
  servers.push(upstream);
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const upstreamUrl = `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`;
  writeSettings(database.db, { "emby.baseUrl": upstreamUrl, "emby.apiKey": "fixture-key" });
  const service = createTencentSystemLibraryService({
    database: database.db,
    readCatalog: (category) =>
      fakeSnapshots(works, { now: new Date().toISOString() }).find((snapshot) => snapshot.category === category)!,
  });
  service.ensureInitialized();
  await service.sync({ force: true });
  const app = createApp({
    database: database.db,
    auth: { sessionSecret: "fixture-secret", verifyCredentials: staticCredentialVerifier("fixture-password") },
    tmdb: {
      search: async () => [],
      details: async () => {
        throw new Error("unexpected_tmdb");
      },
    } as never,
    library: createLibraryService([]),
    tencentSystemLibraries: service,
  });
  const server = app.listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const cookies = new Map<string, string>();
  async function cookieFor(key: string, login: () => Promise<string>) {
    const cached = cookies.get(key);
    if (cached) return cached;
    const value = await login();
    cookies.set(key, value);
    return value;
  }
  return {
    database,
    app,
    base,
    service,
    visible,
    hotId: tencentSystemLibraryIds.get("tencent:hot")!,
    risingId: tencentSystemLibraryIds.get("tencent:rising")!,
    aliceCookie: () => cookieFor("alice", () => loginAsMember(base, database.db, "alice@test.example")),
    bobCookie: () => cookieFor("bob", () => loginAsMember(base, database.db, "bob@test.example")),
    adminCookie: () =>
      cookieFor("admin", async () => {
        const response = await fetch(`${base}/api/auth/login`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ username: "admin", password: "fixture-password" }),
        });
        return (response.headers.get("set-cookie") ?? "").split(";")[0];
      }),
    async close() {
      for (const entry of servers.splice(0)) {
        entry.closeAllConnections();
        await new Promise<void>((resolve) => entry.close(() => resolve()));
      }
      await app.locals.closePublicLibrary?.();
      await service.close();
      database.close();
    },
  };
}

export function request(fixture: TencentHttpFixture, path: string, init: RequestInit = {}) {
  return fetch(`${fixture.base}${path}`, { ...init, signal: AbortSignal.timeout(10_000) });
}

export async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}
