import type { createTencentFetch } from "./fetch";
import { children, pageCards, record, str, validId, type RecordValue } from "./parsers";

const PAGE =
  "https://pbaccess.video.qq.com/trpc.vector_layout.page_view.PageService/getPage?video_appid=3000010&vversion_platform=2&vversion_name=8.5.96";
/** Positive membership only: absence never proves that a VID is a full episode. */
export async function verifiedClipIds(
  cards: RecordValue[],
  cid: string,
  wanted: ReadonlySet<string>,
  request: ReturnType<typeof createTencentFetch>,
  signal?: AbortSignal,
): Promise<Set<string>> {
  const found = new Set<string>(),
    contexts = new Set<string>();
  let card = cards.find((item) => item.type === "pc_video_clips");
  for (let page = 0; card && page <= 10; page++) {
    for (const child of children(card)) {
      const p = record(child.params);
      if (child.type === "pc_video_clips" && p.cid === cid && validId(str(p.vid))) found.add(str(p.vid));
    }
    if ([...wanted].every((id) => found.has(id)) || !wanted.size || record(card.params).has_next !== "true") break;
    const context = str(record(card.params).next_page_context),
      query = new URLSearchParams(context);
    if (
      !context ||
      contexts.has(context) ||
      query.get("cid") !== cid ||
      !validId(query.get("vid") ?? "") ||
      page === 10
    )
      break;
    contexts.add(context);
    try {
      const result = pageCards(
        await request(
          PAGE,
          {
            page_params: {
              cid,
              vid: query.get("vid"),
              page_type: "detail_operation",
              page_id: "detail_page_clips",
              page_context: context,
              req_from: "web_vsite",
              new_mark_label_enabled: "1",
            },
            page_bypass_params: {
              params: {
                caller_id: "3000010",
                platform_id: "2",
                page_type: "detail_operation",
                page_id: "detail_page_clips",
                data_mode: "default",
                user_mode: "default",
                new_mark_label_enabled: "1",
              },
              scene: "operation",
              app_version: "",
              abtest_bypass_id: "",
            },
            page_context: { latestPageContext: context },
          },
          signal,
        ),
      );
      card = result.find((item) => item.type === "pc_video_clips");
    } catch (error) {
      if (signal?.aborted) throw error;
      break;
    }
  }
  return found;
}
