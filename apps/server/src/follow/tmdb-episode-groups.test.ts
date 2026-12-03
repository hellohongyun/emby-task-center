import { describe, expect, it, vi } from "vitest";
import { createFollowTmdbSource } from "./tmdb-source";

const workId = 42;

function summary(id: string, type = 1, group_count = 2, episode_count = 3) {
  return { id, type, group_count, episode_count };
}

function episode(episode_number: number, order: number, season_number = 1) {
  return { show_id: workId, season_number, episode_number, id: 300 + episode_number + season_number * 100, order };
}

function details(id: string) {
  return {
    id,
    groups: [
      { order: 2, episodes: [episode(24, 1), episode(23, 0)] },
      { order: 0, episodes: [episode(2, 0, 0)] },
    ],
  };
}

const listed = (...results: ReturnType<typeof summary>[]) => Response.json({ id: workId, results });
const path = (input: URL | RequestInfo) => new URL(String(input)).pathname;

describe("TMDB alternate episode groups", () => {
  it("retains canonical episode IDs, sorts positions, and caches concurrent reads for one TV show", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) =>
      path(input).endsWith("/episode_groups") ? listed(summary("main")) : Response.json(details("main")),
    );
    const tmdb = createFollowTmdbSource({ tmdbToken: "test", fetchImpl });
    const [first, second] = await Promise.all([tmdb.episodeGroups(workId), tmdb.episodeGroups(workId)]);
    expect(second).toEqual(first);
    expect(first).toEqual([
      {
        groups: [
          { order: 0, episodes: [{ seasonNumber: 0, number: 2, tmdbEpisodeId: 302 }] },
          {
            order: 2,
            episodes: [
              { seasonNumber: 1, number: 23, tmdbEpisodeId: 423 },
              { seasonNumber: 1, number: 24, tmdbEpisodeId: 424 },
            ],
          },
        ],
      },
    ]);
    expect(fetchImpl.mock.calls.map(([input]) => path(input))).toEqual([
      "/3/tv/42/episode_groups",
      "/3/tv/episode_group/main",
    ]);
  });

  it("limits detail calls, prioritizes broadcast orders, and skips unsupported or unsafe summaries", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (input) => {
      const endpoint = path(input);
      if (endpoint.endsWith("/episode_groups")) {
        return listed(
          summary("story", 5),
          summary("digital", 4),
          summary("invalid/endpoint", 1),
          summary("single", 1, 1),
          summary("broadcast", 7),
          summary("absolute", 2),
          summary("unknown", 8),
          summary("disc", 3),
          summary("production", 6),
          summary("original", 1),
          summary("original", 1),
          summary("extra", 5),
        );
      }
      return Response.json(details(endpoint.split("/").at(-1)!));
    });
    const tmdb = createFollowTmdbSource({ tmdbToken: "test", fetchImpl });
    expect(await tmdb.episodeGroups(workId)).toHaveLength(6);
    expect(fetchImpl.mock.calls.slice(1).map(([input]) => path(input).split("/").at(-1))).toEqual([
      "original",
      "broadcast",
      "absolute",
      "digital",
      "production",
      "story",
    ]);
  });

  it.each(["foreign_show", "duplicate_order", "duplicate_episode", "partial_counts", "skipped_position"])(
    "drops malformed order %s and retains an independent valid result",
    async (conflict) => {
      const invalid = details("invalid");
      const [first, second] = invalid.groups;
      switch (conflict) {
        case "foreign_show":
          first!.episodes[0]!.show_id = 999;
          break;
        case "duplicate_order":
          first!.order = second!.order;
          break;
        case "duplicate_episode":
          first!.episodes[0]!.id = second!.episodes[0]!.id;
          break;
        case "partial_counts":
          first!.episodes.pop();
          break;
        default:
          first!.episodes[0]!.order = 4;
      }
      const fetchImpl = vi.fn<typeof fetch>(async (input) => {
        const endpoint = path(input);
        if (endpoint.endsWith("/episode_groups")) return listed(summary("invalid"), summary("good"));
        return Response.json(endpoint.endsWith("/invalid") ? invalid : details("good"));
      });
      const tmdb = createFollowTmdbSource({ tmdbToken: "test", fetchImpl });
      expect(await tmdb.episodeGroups(workId)).toHaveLength(1);
    },
  );

  it("returns no verified alternative when the service is unavailable and honors an abort in flight", async () => {
    const unavailable = createFollowTmdbSource({
      tmdbToken: "test",
      fetchImpl: async () => new Response(null, { status: 503 }),
    });
    await expect(unavailable.episodeGroups(workId)).resolves.toEqual([]);
    const controller = new AbortController();
    const stopped = new Error("stop check");
    const cancelled = createFollowTmdbSource({
      tmdbToken: "test",
      signal: controller.signal,
      fetchImpl: async (input) => {
        if (path(input).endsWith("/episode_groups")) return listed(summary("stop"));
        controller.abort(stopped);
        throw stopped;
      },
    });
    await expect(cancelled.episodeGroups(workId)).rejects.toBe(stopped);
  });
});
