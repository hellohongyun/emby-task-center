import { afterEach, expect, it } from "vitest";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import type { TencentWorkDetails } from "@emby-task-center/contracts/tencent-anime";
import { createTencentStore } from "./store";
import { tencentDetailDue, tencentDetailFreshnessMs } from "./sync-policy";
import { defaultTencentAnimeSettings } from "@emby-task-center/contracts/tencent-anime";

let db: DatabaseHandle;
afterEach(() => db?.close());
it("keeps the last verified episode set across repeated partial responses and resets retry backoff on recovery", () => {
  db = createDatabase(":memory:");
  const store = createTencentStore(db.db);
  const at = "2026-11-29T00:00:00.000Z";
  store.boardSuccess("search", [{ id: "anime001", title: "测试动画", rank: 1, year: 2026, posterUrl: null }], at);
  const full: TencentWorkDetails = {
    ...store.works()[0].details,
    releaseState: "released",
    episodesComplete: true,
    episodes: [1, 2, 3].map((number) => ({ id: `vid${number}`, number, title: "", access: "vip", availableAt: null })),
  };
  store.detailSuccess(store.works()[0], full, at);
  for (let i = 0; i < 3; i++)
    store.detailSuccess(
      store.works()[0],
      { ...full, episodesComplete: false, episodes: full.episodes.slice(0, 1), directoryWarning: "目录分页中断" },
      at,
    );
  const partial = store.works()[0];
  expect(partial.details.episodes.map((episode) => episode.number)).toEqual([1, 2, 3]);
  expect(partial.detailError).toBe("目录分页中断");
  expect(partial.detailFailures).toBe(3);
  expect(tencentDetailDue(partial, defaultTencentAnimeSettings, Date.parse(at) + 31 * 60_000)).toBe(false);
  expect(tencentDetailDue(partial, defaultTencentAnimeSettings, Date.parse(at) + 121 * 60_000)).toBe(true);
  store.detailSuccess(partial, full, at);
  expect(store.works()[0].detailFailures).toBe(0);
  expect(store.works()[0].detailError).toBeNull();
  const archived = store.works()[0];
  archived.details.totalEpisodes = 3;
  archived.ranks.forEach((rank) => {
    rank.current = false;
  });
  expect(tencentDetailDue(archived, defaultTencentAnimeSettings, Date.parse(at) + 23 * 3600_000)).toBe(false);
  expect(tencentDetailDue(archived, defaultTencentAnimeSettings, Date.parse(at) + 25 * 3600_000)).toBe(true);
  expect(tencentDetailFreshnessMs(archived, defaultTencentAnimeSettings)).toBeGreaterThan(24 * 3600_000);
});
