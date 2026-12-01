import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import type { InventoryCandidate } from "./match";
import type { StoredWork } from "./store";
import type { TencentIdentityProvider } from "./identity-provider";
import { applyTencentIdentityCache, refreshTencentIdentity, smartWorkOf, tencentIdentityDue } from "./identity-cache";

const item = (values: Partial<InventoryCandidate> = {}): InventoryCandidate => ({
  libraryItemId: 1,
  rootId: 1,
  embyItemId: "series1",
  title: "动画",
  year: 2022,
  tmdbId: 100,
  rootName: "动漫",
  seasons: [1, 2],
  episodes: [],
  aliases: [],
  valid: true,
  ...values,
});
const work = (): StoredWork => ({
  details: {
    id: "cover",
    title: "动画年番",
    year: 2022,
    tmdbId: null,
    posterUrl: null,
    overview: "",
    releaseState: "released",
    episodes: [],
    episodesComplete: true,
    totalEpisodes: null,
    updateText: null,
  },
  binding: { mode: "auto", episodeOffset: 0 },
  ranks: [],
  firstSeenAt: "",
  lastSeenAt: "",
  detailFetchedAt: null,
  detailAttemptAt: null,
  detailError: null,
  episodeFirstSeen: {},
});
const evidence = {
  seasons: [
    {
      season: 2,
      premiereDate: "2022-07-31",
      premiereYear: 2022,
      episodes: [{ number: 1, title: "神秘的魂殿", durationSeconds: 1415 }],
    },
  ],
  contentKind: "animation" as const,
};
let db: DatabaseHandle, folder: string, path: string, clock: number;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "tencent-identity-cache-"));
  path = join(folder, "test.db");
  db = createDatabase(path);
  clock = Date.parse("2026-11-29T00:00:00Z");
});
afterEach(() => {
  db.close();
  rmSync(folder, { recursive: true, force: true });
  vi.restoreAllMocks();
});
const rows = () => db.db.all<{ payload_json: string }>(sql`SELECT payload_json FROM tencent_anime_identity_cache`);
async function refresh(
  provider: TencentIdentityProvider = async () => structuredClone(evidence),
  candidates = [item()],
) {
  await refreshTencentIdentity(
    db.db,
    candidates,
    provider,
    () => clock,
    new AbortController().signal,
    (write) => write(),
  );
}

describe("Tencent persisted season evidence cache", () => {
  it("invalidates inventory older than a new scan and prioritizes a complete refresh", async () => {
    const source = work();
    source.details.episodes = [{ id: "video1", number: 1, title: "第1集", access: "unknown", availableAt: null }];
    const first = item();
    const second = item({ libraryItemId: 2, embyItemId: "series2", title: "动画：续章" });
    const snapshot = {
      ...evidence,
      inventoryComplete: true,
      inventory: [{ season: 2, number: 1, title: "神秘的魂殿", durationSeconds: 1415 }],
    };
    await refresh(async () => snapshot, [first, second]);
    const scanned = item({ inventoryScannedAt: clock + 1000 });
    applyTencentIdentityCache(db.db, [scanned], clock + 2000);
    expect(scanned.seasonDetails).toEqual(evidence.seasons);
    expect(scanned.identityInventoryComplete).toBe(false);
    expect(scanned.remoteInventory).toBeUndefined();
    expect(tencentIdentityDue(db.db, [source], [scanned, second], clock + 2000)).toEqual([scanned]);
    clock += 3000;
    await refresh(async () => ({ ...snapshot, inventory: [] }), [scanned]);
    applyTencentIdentityCache(db.db, [scanned], clock);
    expect(scanned.identityInventoryComplete).toBe(true);
    expect(scanned.remoteInventory).toEqual([]);
    expect(tencentIdentityDue(db.db, [source], [scanned, second], clock)).toEqual([]);
  });
  it("persists across reopening and expires at its bounded evidence lifetime", async () => {
    await refresh();
    db.close();
    db = createDatabase(path);
    const loaded = item();
    applyTencentIdentityCache(db.db, [loaded], clock);
    expect(loaded.seasonDetails).toEqual(evidence.seasons);
    expect(loaded.contentKind).toBe("animation");
    const stale = item();
    applyTencentIdentityCache(db.db, [stale], clock + 24 * 3600_000 + 1);
    expect(stale.seasonDetails).toBeUndefined();
    const future = item();
    applyTencentIdentityCache(db.db, [future], clock - 1);
    expect(future.seasonDetails).toBeUndefined();
    applyTencentIdentityCache(db.db, [loaded], clock + 24 * 3600_000 + 1);
    expect(loaded.seasonDetails).toBeUndefined();
    expect(loaded.contentKind).toBeUndefined();
  });
  it("rechecks successful evidence after six hours and failed evidence after fifteen minutes", async () => {
    expect(tencentIdentityDue(db.db, [work()], [item()], clock)).toHaveLength(1);
    await refresh();
    expect(tencentIdentityDue(db.db, [work()], [item()], clock + 6 * 3600_000 - 1)).toEqual([]);
    expect(tencentIdentityDue(db.db, [work()], [item()], clock + 6 * 3600_000)).toHaveLength(1);
    await refresh(async () => {
      throw new Error("不可读取季资料");
    });
    const unloaded = item();
    applyTencentIdentityCache(db.db, [unloaded], clock);
    expect(unloaded.seasonDetails).toBeUndefined();
    expect(tencentIdentityDue(db.db, [work()], [item()], clock + 15 * 60_000 - 1)).toEqual([]);
    expect(tencentIdentityDue(db.db, [work()], [item()], clock + 15 * 60_000)).toHaveLength(1);
  });
  it("invalidates season changes, version changes and local classification changes without requerying identical sets", async () => {
    await refresh();
    expect(tencentIdentityDue(db.db, [work()], [item({ seasons: [2, 1, 1] })], clock)).toEqual([]);
    for (const values of [{ seasons: [1, 2, 3] }, { tmdbId: 999 }, { contentKind: "live_action" as const }]) {
      const changed = item(values);
      applyTencentIdentityCache(db.db, [changed], clock);
      expect(changed.seasonDetails).toBeUndefined();
      expect(tencentIdentityDue(db.db, [work()], [changed], clock)).toHaveLength(1);
    }
    const applied = item();
    applyTencentIdentityCache(db.db, [applied], clock);
    applyTencentIdentityCache(db.db, [applied], clock);
    expect(tencentIdentityDue(db.db, [work()], [applied], clock)).toEqual([]);
  });
  it("rejects corrupted derived payload shape instead of applying unvalidated season data", async () => {
    await refresh();
    const saved = JSON.parse(rows()[0].payload_json);
    saved.evidence.seasons = "not seasons";
    db.db.run(sql`UPDATE tencent_anime_identity_cache SET payload_json=${JSON.stringify(saved)}`);
    const candidate = item();
    applyTencentIdentityCache(db.db, [candidate], clock);
    expect(candidate.seasonDetails).toBeUndefined();
    expect(tencentIdentityDue(db.db, [work()], [candidate], clock)).toHaveLength(1);
  });
  it("does not publish a deferred successful write after cancellation", async () => {
    const controller = new AbortController();
    const pending: Array<() => void> = [];
    await refreshTencentIdentity(
      db.db,
      [item()],
      async () => evidence,
      () => clock,
      controller.signal,
      (write) => pending.push(write),
    );
    controller.abort();
    pending.forEach((write) => write());
    expect(rows()).toEqual([]);
  });
  it("cancels a provider that ignores signals and rejects its eventual late result", async () => {
    const controller = new AbortController();
    let resolve!: (value: typeof evidence) => void;
    const provider: TencentIdentityProvider = () =>
      new Promise((done) => {
        resolve = done;
      });
    const running = refreshTencentIdentity(
      db.db,
      [item()],
      provider,
      () => clock,
      controller.signal,
      (write) => write(),
    );
    controller.abort();
    await running;
    resolve(evidence);
    await Promise.resolve();
    expect(rows()).toEqual([]);
  });
  it("bounds provider duration and records retry backoff without using timed-out evidence", async () => {
    const timed = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timed.signal);
    let resolve!: (value: typeof evidence) => void;
    const running = refreshTencentIdentity(
      db.db,
      [item()],
      () =>
        new Promise((done) => {
          resolve = done;
        }),
      () => clock,
      new AbortController().signal,
      (write) => write(),
    );
    timed.abort(new Error("分季读取超时"));
    await running;
    resolve(evidence);
    await Promise.resolve();
    expect(timeout).toHaveBeenCalledWith(35_000);
    expect(JSON.parse(rows()[0].payload_json).error).toBe("分季读取超时");
    expect(tencentIdentityDue(db.db, [work()], [item()], clock)).toEqual([]);
  });
  it("uses source neighbors only for discovery and excludes editorial compilations from related titles", () => {
    const source = work();
    source.details.relatedWorks = [
      { id: "a", title: "动画三年之约" },
      { id: "b", title: "动画合集篇" },
    ];
    const smart = smartWorkOf(source);
    expect(smart.relatedTitles).toEqual(["动画三年之约"]);
    expect(smart).not.toHaveProperty("aliases");
  });
  it("resolves related CIDs to known full titles for discovery without borrowing neighbor identity evidence", () => {
    const source = work();
    source.details.title = "无空格章节三年之约";
    source.details.relatedWorks = [{ id: "neighbor", title: "年番" }];
    const neighbor = work();
    neighbor.details.id = "neighbor";
    neighbor.details.title = "完整基础作品年番";
    neighbor.details.year = 1900;
    neighbor.details.premiereDate = "1900-01-01";
    const known = new Map([["neighbor", neighbor]]);
    const smart = smartWorkOf(source, known);
    expect(smart.relatedTitles).toEqual(["完整基础作品年番"]);
    expect(smart.year).toBe(2022);
    expect(smart.premiereDate).toBeUndefined();
    expect(tencentIdentityDue(db.db, [source, neighbor], [item({ title: "完整基础作品" })], clock)).toHaveLength(1);
    expect(smartWorkOf(source).relatedTitles).toEqual([]);
  });
  it.each(["title", "premiereDate"])("does not apply malformed cached season %s metadata", async (field) => {
    await refresh();
    const saved = JSON.parse(rows()[0].payload_json);
    saved.evidence.seasons[0][field] = { invalid: true };
    db.db.run(sql`UPDATE tencent_anime_identity_cache SET payload_json=${JSON.stringify(saved)}`);
    const candidate = item();
    applyTencentIdentityCache(db.db, [candidate], clock);
    expect(candidate.seasonDetails).toBeUndefined();
  });
});
