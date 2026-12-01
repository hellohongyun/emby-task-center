import { expect, it } from "vitest";
import type { TencentEpisode } from "@emby-task-center/contracts/tencent-anime";
import { episodeList } from "./format";

it("keeps interior gaps and separates extra paid episode ranges", () => {
  const episodes: TencentEpisode[] = [1, 2, 4, 5, 6, 7, 9].map((number) => ({
    id: String(number),
    number,
    title: "",
    access: [6, 7].includes(number) ? "paid" : "vip",
    availableAt: null,
  }));
  expect(episodeList(episodes)).toBe("1–2、4–5、6–7（额外付费）、9");
  expect(episodes.map((entry) => entry.number)).toEqual([1, 2, 4, 5, 6, 7, 9]);
});
