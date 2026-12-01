import { describe, expect, it, vi } from "vitest";
import { createTencentFetch } from "./fetch";
import { verifiedClipIds } from "./source-clips";
import { categoryExtra } from "./category-extras";

const cid = "mzc00200r6unr9f",
  vid = "x4103q6dght";
const cursor = `page=1&cid=${cid}&vid=r41029t8t0w&clips_page_size=50`;
function clips(videos: Array<{ vid: string; cid: string }>, next = "") {
  return {
    type: "pc_video_clips",
    params: { has_next: next ? "true" : "false", next_page_context: next },
    children_list: { list: { cards: videos.map((params) => ({ type: "pc_video_clips", params })) } },
  };
}
describe("explicit official clip directory membership", () => {
  it("follows the actual raw string cursor protocol and proves a matching CID/VID", async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      expect(body.page_params).toMatchObject({ cid, page_id: "detail_page_clips", page_context: cursor });
      expect(body.page_context).toEqual({ latestPageContext: cursor });
      return Response.json({ ret: 0, data: { CardList: [clips([{ cid, vid }])] } });
    });
    const result = await verifiedClipIds([clips([], cursor)], cid, new Set([vid]), createTencentFetch(fetcher));
    expect(result.has(vid)).toBe(true);
    const video = {
      type: "pc_web_episode_list",
      params: { cid, vid, title: "无编号故事标题", is_trailer: "0", duration: "100" },
    };
    expect(categoryExtra(video, cid, "documentary", true, Date.now(), result)).toMatchObject({
      reason: "官方精彩片花目录中的附加视频",
    });
    expect(categoryExtra(video, cid, "documentary", true, Date.now(), new Set())).toBeNull();
    expect(
      categoryExtra(
        { ...video, params: { ...video.params, c_title_output: "1" } },
        cid,
        "documentary",
        true,
        Date.now(),
        result,
      ),
    ).toBeNull();
  });
  it("never treats foreign membership or inability to load the next page as positive proof", async () => {
    const fail = vi.fn<typeof fetch>().mockResolvedValue(new Response("", { status: 503 }));
    const result = await verifiedClipIds(
      [clips([{ vid, cid: "mzc00200other" }], cursor)],
      cid,
      new Set([vid]),
      createTencentFetch(fail),
    );
    expect(result.has(vid)).toBe(false);
  });
  it("stops repeated/mismatched cursors and propagates cancellation", async () => {
    const repeated = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => Response.json({ ret: 0, data: { CardList: [clips([], cursor)] } }));
    await verifiedClipIds([clips([], cursor)], cid, new Set([vid]), createTencentFetch(repeated));
    expect(repeated).toHaveBeenCalledOnce();
    await verifiedClipIds(
      [clips([], "page=1&cid=mzc00200other&vid=r41029t8t0w")],
      cid,
      new Set([vid]),
      createTencentFetch(repeated),
    );
    expect(repeated).toHaveBeenCalledOnce();
    const controller = new AbortController();
    controller.abort();
    await expect(
      verifiedClipIds([clips([], cursor)], cid, new Set([vid]), createTencentFetch(repeated), controller.signal),
    ).rejects.toBeDefined();
  });
});
