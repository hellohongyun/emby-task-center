import { describe, expect, it, vi } from "vitest";
import { groupSubtitledFollowSequels } from "./subtitled-sequels";

const root = {
  id: 123,
  title: "晨星物语",
  originalTitle: "Morning Star",
  firstAirDate: "2022-01-06",
  lastAirDate: "2022-06-30",
  regularSeasons: [1, 2],
};
const sequel = {
  id: 124,
  title: "晨星物语：北风",
  originalTitle: "Morning Star: North Wind",
  firstAirDate: "2022-07-07",
  lastAirDate: "2022-12-01",
  regularSeasons: [1],
};

function credits(id: number, { replacement = false, differentRoles = false, episodeCount = 5 } = {}) {
  return {
    id,
    cast: ["Captain Mera", "Doctor Asa", "Navigator Lian"].map((name, index) => ({
      id: 1000 + index + (replacement ? 10 : 0),
      roles: [{ character: differentRoles ? `Captain ${index}` : name, episode_count: episodeCount }],
    })),
  };
}

describe("subtitled follow sequels", () => {
  it.each([{ replacement: true }, { differentRoles: true }, { episodeCount: 1 }])(
    "leaves separate credits ungrouped with evidence %o",
    async (difference) => {
      const loadCredits = vi.fn(async (id: number) => credits(id, id === sequel.id ? difference : {}));
      expect((await groupSubtitledFollowSequels([root, sequel], new Map(), loadCredits)).size).toBe(0);
      expect(loadCredits).toHaveBeenCalledTimes(2);
    },
  );

  it("keeps overlapping, distant, disqualified and ambiguous pairs independent without requesting credits", async () => {
    const loadCredits = vi.fn(async (id: number) => credits(id));
    const variations = [
      [{ ...sequel, firstAirDate: "2022-06-29" }],
      [{ ...sequel, firstAirDate: "2023-01-01" }],
      [{ ...sequel, originalTitle: "Our Northern Wind" }],
      [{ ...sequel, aliases: ["Morning Star Spinoff"] }],
      [sequel, { ...sequel, id: 125 }],
    ];
    for (const entries of variations)
      expect((await groupSubtitledFollowSequels([root, ...entries], new Map(), loadCredits)).size).toBe(0);
    expect(loadCredits).not.toHaveBeenCalled();
  });

  it("keeps both catalogues available if supplemental evidence cannot be loaded", async () => {
    const loadCredits = async () => {
      throw new Error("unavailable");
    };
    expect((await groupSubtitledFollowSequels([root, sequel], new Map(), loadCredits)).size).toBe(0);
  });
});
