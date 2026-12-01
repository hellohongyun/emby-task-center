import { afterEach, describe, expect, it } from "vitest";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import type { EmbyClient } from "../integrations/emby-client";
import { createEmbyScan } from "../library/emby-scanner";
import { createLibraryService } from "../library/service";
import { createTencentAnimeService } from "./service";
import { readTencentInventory } from "./match";

let db: DatabaseHandle;
afterEach(() => db?.close());

describe("Tencent matching against real Emby scan persistence", () => {
  it.each([true, false])(
    "groups real episode rows with artwork=%s and compares the selected season only",
    async (hasPrimaryImage) => {
      db = createDatabase(":memory:");
      const emby = {
        configured: true,
        listLibraryItems: async () => [
          { id: "series001", name: "测试动画", type: "tv", year: 2026, genres: [], tmdbId: null, hasPrimaryImage },
          {
            id: "movie001",
            name: "测试动画",
            type: "movie",
            year: 2026,
            genres: [],
            tmdbId: null,
            hasPrimaryImage: true,
          },
        ],
        listItemEpisodes: async () => [
          { id: "episode001", seasonNumber: 1, episodeNumber: 1 },
          { id: "episode002", seasonNumber: 1, episodeNumber: 2 },
          { id: "episode003", seasonNumber: 2, episodeNumber: 3 },
        ],
      } as unknown as EmbyClient;
      const library = createLibraryService(
        [{ id: "anime", name: "动漫", mediaType: "mixed", path: "emby:root001" }],
        createEmbyScan(emby),
        db.db,
      );
      await library.scanEnabledRoots();
      const inventory = readTencentInventory(db.db);
      expect(inventory.items).toHaveLength(1);
      expect(inventory.items[0]).toMatchObject({ embyItemId: "series001", seasons: [1, 2] });
      expect(inventory.items[0].episodes.map((e) => e.number).filter(Boolean)).toEqual([1, 2, 3]);
      const source = {
        fetchBoard: async () => [{ id: "cover001", title: "测试动画", rank: 1, year: 2026, posterUrl: null }],
        fetchWork: async () => ({
          id: "cover001",
          title: "测试动画",
          year: 2026,
          posterUrl: null,
          overview: "",
          tmdbId: null,
          releaseState: "released" as const,
          episodesComplete: true,
          totalEpisodes: 3,
          updateText: null,
          episodes: [1, 2, 3].map((number) => ({
            id: `vid${number}`,
            number,
            title: String(number),
            access: "vip" as const,
            availableAt: null,
          })),
        }),
      };
      const service = createTencentAnimeService({ database: db.db, source });
      service.updateSettings({ enabled: true, boardIntervalMinutes: 30, detailIntervalMinutes: 15, graceMinutes: 0 });
      await service.sync();
      expect(service.catalog().items[0].availability.status).toBe("needs_review");
      expect(service.catalog().items[0].match.reason).toContain("同名电影");
      service.setMatch("cover001", {
        mode: "manual",
        libraryItemId: inventory.items[0].libraryItemId,
        season: 1,
        episodeOffset: 0,
      });
      const result = service.catalog().items[0];
      expect(result.match.embyItemId).toBe("series001");
      expect(result.availability.missingEpisodes.map((episode) => episode.number)).toEqual([3]);
      await service.close();
    },
  );
});
