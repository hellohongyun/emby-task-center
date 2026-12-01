import { describe, expect, it } from "vitest";
import { inferTencentSmartMatch, type SmartMatchCandidate, type SmartMatchWork } from "./smart-match";

const stories = ["使者", "通道", "驿站", "根脉", "造像", "丝路", "敦煌", "会盟", "苍生", "宝藏"];
function source(): SmartMatchWork {
  return {
    title: "历史长廊",
    year: 2026,
    tmdbId: null,
    contentKind: "documentary",
    episodes: stories.map((subtitle, index) => ({
      number: index + 1,
      subtitle: `《历史长廊》第${index + 1}集：${subtitle}`,
      durationSeconds: 2860,
    })),
  };
}
function target(): SmartMatchCandidate {
  return {
    libraryItemId: 1,
    rootId: 1,
    embyItemId: "documentary001",
    title: "历史长廊",
    aliases: [],
    year: 2023,
    tmdbId: 101,
    contentKind: "documentary",
    seasons: [1],
    seasonDetails: [
      {
        season: 1,
        premiereYear: 2023,
        premiereDate: "2023-03-03",
        episodes: stories.map((title, index) => ({ number: index + 1, title, durationSeconds: null })),
      },
    ],
  };
}

describe("documentary episode prefix and short-story evidence", () => {
  it("verifies a long unique short-story sequence after removing only trusted work and ordinal prefixes", () => {
    const result = inferTencentSmartMatch(source(), [target()]);
    expect(result).toMatchObject({ state: "matched", season: 1, episodeOffset: 0, method: "episode_titles" });
    expect(result.evidence.some((line) => line.includes("至少五个"))).toBe(true);
  });

  it("retains a strong sequence when the title itself carries a reliable episode ordinal", () => {
    const input = source();
    input.episodes = input.episodes.map((episode, index) => ({
      ...episode,
      subtitle: undefined,
      title: `第${episode.number}集：${stories[index]}`,
    }));
    expect(inferTencentSmartMatch(input, [target()]).state).toBe("matched");
  });

  it("does not use fewer than five uncorroborated short titles to cross a year difference", () => {
    const input = source();
    input.episodes = input.episodes.slice(0, 4);
    expect(inferTencentSmartMatch(input, [target()]).state).toBe("ambiguous");
  });

  it("requires a majority of the released source, not five coincidental matches from a much longer directory", () => {
    const candidate = target();
    candidate.seasonDetails![0].episodes = candidate.seasonDetails![0].episodes!.slice(0, 5);
    expect(inferTencentSmartMatch(source(), [candidate]).state).toBe("ambiguous");
  });

  it("rejects matching short words in inconsistent order and arithmetic offsets", () => {
    const candidate = target();
    candidate.seasonDetails![0].episodes = candidate.seasonDetails![0].episodes!.map((episode, index) => ({
      ...episode,
      number: index % 2 === 0 ? episode.number + 1 : episode.number - 1,
    }));
    expect(inferTencentSmartMatch(source(), [candidate]).state).toBe("ambiguous");
  });

  it("does not choose among distinct compatible documentaries with the same short-story sequence", () => {
    expect(inferTencentSmartMatch(source(), [target(), { ...target(), libraryItemId: 2, tmdbId: 202 }]).state).toBe(
      "ambiguous",
    );
  });

  it("preserves known TMDB identity and explicit original-premiere conflicts", () => {
    expect(inferTencentSmartMatch({ ...source(), tmdbId: 202 }, [target()]).state).toBe("ambiguous");
    expect(inferTencentSmartMatch({ ...source(), premiereDate: "2026-03-03" }, [target()]).state).toBe("ambiguous");
  });

  it("does not override known incompatible runtimes with a long sequence of short words", () => {
    const candidate = target();
    candidate.seasonDetails![0].episodes!.forEach((episode) => {
      episode.durationSeconds = 2300;
    });
    expect(inferTencentSmartMatch(source(), [candidate]).state).toBe("ambiguous");
  });

  it.each(["animation", "live_action"] as const)(
    "does not reuse the documentary short-title shortcut for %s",
    (contentKind) => {
      expect(inferTencentSmartMatch({ ...source(), contentKind }, [{ ...target(), contentKind }]).state).toBe(
        "ambiguous",
      );
    },
  );

  it("does not strip an unrelated work prefix or accept an ordinal inconsistent with the source number", () => {
    const foreign = source();
    foreign.episodes = foreign.episodes.map((episode) => ({
      ...episode,
      subtitle: episode.subtitle!.replace("历史长廊", "其他作品"),
    }));
    expect(inferTencentSmartMatch(foreign, [target()]).state).toBe("ambiguous");
    const shifted = source();
    shifted.episodes = shifted.episodes.map((episode, index) => ({
      ...episode,
      subtitle: `第${index + 2}集：${stories[index]}`,
    }));
    expect(inferTencentSmartMatch(shifted, [target()]).state).toBe("ambiguous");
  });

  it("allows three unique short stories when each has strict independent runtime support", () => {
    const input = source();
    input.episodes = input.episodes.slice(0, 3);
    const candidate = target();
    candidate.seasonDetails![0].episodes = candidate
      .seasonDetails![0].episodes!.slice(0, 3)
      .map((episode) => ({ ...episode, durationSeconds: 2864 }));
    expect(inferTencentSmartMatch(input, [candidate]).state).toBe("matched");
    candidate.seasonDetails![0].episodes!.forEach((episode) => {
      episode.durationSeconds = 1800;
    });
    expect(inferTencentSmartMatch(input, [candidate]).state).toBe("ambiguous");
  });

  it("removes verified long-title prefixes without widening short-title behavior for ordinary TV", () => {
    const titles = ["边境小城的来客", "山川之间的通道", "风雨驿站的故事"];
    const input = {
      ...source(),
      contentKind: "live_action" as const,
      episodes: titles.map((subtitle, index) => ({
        number: index + 1,
        subtitle: `《历史长廊》第${index + 1}集：${subtitle}`,
      })),
    };
    const candidate = {
      ...target(),
      contentKind: "live_action" as const,
      seasonDetails: [{ season: 1, episodes: titles.map((title, index) => ({ number: index + 1, title })) }],
    };
    expect(inferTencentSmartMatch(input, [candidate]).state).toBe("matched");
  });
});
