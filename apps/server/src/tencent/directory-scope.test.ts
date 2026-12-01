import { afterEach, expect, it } from "vitest";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { defaultTencentAnimeSettings, type TencentWorkDetails } from "@emby-task-center/contracts/tencent-anime";
import { createTencentStore } from "./store";
import { tencentAvailability } from "./availability";
import { tencentDetailDue } from "./sync-policy";

let handle: DatabaseHandle;
afterEach(() => handle?.close());
function setup() {
  handle = createDatabase(":memory:");
  const store = createTencentStore(handle.db);
  store.boardSuccess(
    "hot",
    [{ id: "annual01", category: "variety", title: "年度节目", rank: 1, year: 2010, posterUrl: null }],
    "2026-12-31T15:59:00Z",
    undefined,
    "variety",
  );
  const details = (year: number): TencentWorkDetails => ({
    ...store.get("annual01")!.details,
    directoryScope: { year, label: `${year}年度已上线正片` },
    releaseState: "released",
    episodesComplete: true,
    episodes: [
      {
        id: `vid${year}`,
        number: 1,
        title: "第1期",
        label: "第1期",
        period: { issue: 1 },
        access: "paid",
        availableAt: null,
      },
    ],
  });
  return { store, details };
}
it("keeps last year's snapshot in history without displaying it as the new year's directory", () => {
  const { store, details } = setup();
  store.detailSuccess(store.get("annual01")!, details(2026), "2026-12-31T15:59:00Z");
  store.detailSuccess(
    store.get("annual01")!,
    { ...details(2027), episodesComplete: false, episodes: [], directoryWarning: "尚无今年分区" },
    "2026-12-31T16:01:00Z",
  );
  const saved = store.get("annual01")!;
  expect(saved.details.directoryScope?.year).toBe(2027);
  expect(saved.details.episodes).toEqual([]);
  expect(saved.verifiedDetails?.episodes[0].id).toBe("vid2026");
  expect(saved.episodeFirstSeen["2026:1"]).toBe("2026-12-31T15:59:00Z");
});
it("starts a fresh waiting period when an annual issue number resets", () => {
  const { store, details } = setup();
  store.detailSuccess(store.get("annual01")!, details(2026), "2026-12-31T15:59:00Z");
  store.detailSuccess(store.get("annual01")!, details(2027), "2026-12-31T16:01:00Z");
  const saved = store.get("annual01")!;
  expect(saved.episodeFirstSeen["2027:1"]).toBe("2026-12-31T16:01:00Z");
  const result = tencentAvailability(
    saved,
    {
      mode: "auto",
      state: "unmatched",
      libraryItemId: null,
      embyItemId: null,
      title: null,
      season: null,
      episodeOffset: 0,
      candidates: [],
      reason: null,
    },
    [],
    true,
    defaultTencentAnimeSettings,
    Date.parse("2026-12-31T16:02:00Z"),
  );
  expect(result.status).toBe("waiting");
});
it("accepts a verified upcoming new-year scope without treating last year's releases as a regression", () => {
  const { store, details } = setup();
  store.detailSuccess(store.get("annual01")!, details(2026), "2026-12-31T15:59:00Z");
  store.detailSuccess(
    store.get("annual01")!,
    { ...details(2027), releaseState: "upcoming", episodesComplete: false, episodes: [] },
    "2026-12-31T16:01:00Z",
  );
  const saved = store.get("annual01")!;
  expect(saved.details.directoryScope?.year).toBe(2027);
  expect(saved.detailError).toBeNull();
  expect(saved.verifiedDetails?.directoryScope?.year).toBe(2026);
});
it("invalidates old-year conclusions and schedules an immediate recheck at the Beijing new year", () => {
  const { store, details } = setup();
  store.detailSuccess(store.get("annual01")!, details(2026), "2026-12-31T15:59:00Z");
  const saved = store.get("annual01")!,
    now = Date.parse("2026-12-31T16:00:00Z");
  expect(tencentDetailDue(saved, defaultTencentAnimeSettings, now)).toBe(true);
  const result = tencentAvailability(
    saved,
    {
      mode: "auto",
      state: "unmatched",
      libraryItemId: null,
      embyItemId: null,
      title: null,
      season: null,
      episodeOffset: 0,
      candidates: [],
      reason: null,
    },
    [],
    true,
    defaultTencentAnimeSettings,
    now,
  );
  expect(result.status).toBe("unknown");
  expect(result.missingEpisodes).toEqual([]);
  expect(result.reason).toContain("旧年度");
  store.detailFailure(saved, "2026-12-31T16:00:00Z", "年度读取失败");
  expect(tencentDetailDue(store.get("annual01")!, defaultTencentAnimeSettings, now + 60_000)).toBe(false);
});
it("starts the grace period for a newly observed lower part even if its source timestamp is missing", () => {
  const { store, details } = setup();
  const upper = details(2026);
  const part = (id: string, label: "上" | "下") => ({
    id,
    label,
    title: `第1期${label}`,
    durationSeconds: 1800,
    access: "paid" as const,
    availableAt: null,
  });
  upper.episodes[0].parts = [part("upper01", "上")];
  store.detailSuccess(store.get("annual01")!, upper, "2026-11-30T12:00:00Z");
  const complete = details(2026);
  complete.episodes[0].parts = [part("upper01", "上"), part("lower01", "下")];
  store.detailSuccess(store.get("annual01")!, complete, "2026-11-30T14:00:00Z");
  const result = tencentAvailability(
    store.get("annual01")!,
    {
      mode: "auto",
      state: "unmatched",
      libraryItemId: null,
      embyItemId: null,
      title: null,
      season: null,
      episodeOffset: 0,
      candidates: [],
      reason: null,
    },
    [],
    true,
    defaultTencentAnimeSettings,
    Date.parse("2026-11-30T14:01:00Z"),
  );
  expect(result.status).toBe("waiting");
  expect(result.waitingEpisodes[0].number).toBe(1);
});
