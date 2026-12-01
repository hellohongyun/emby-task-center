import type { TencentCategory } from "@emby-task-center/contracts/tencent-anime";
import type { SmartContentKind } from "./smart-match-types";

export const sourceContentKind = (category: TencentCategory = "anime"): SmartContentKind =>
  (
    ({
      anime: "animation",
      tv: "live_action",
      movie: "unknown",
      variety: "variety",
      documentary: "documentary",
    }) as const
  )[category];

/** Specific content genres take precedence over broad story genres such as drama or comedy. */
export function inventoryContentKind(title: string, root: string, genres: string): SmartContentKind {
  const info = `${genres} ${root}`;
  if (/动态漫|motion\s*comic/i.test(title)) return "motion_comic";
  if (/纪录|紀錄|documentary/i.test(info)) return "documentary";
  if (/综艺|綜藝|真人秀|脱口秀|reality|talk[ -]?show/i.test(info)) return "variety";
  if (/动画|動漫|动漫|animation/i.test(info)) return "animation";
  if (/真人版|live[ -]?action|电视剧|電視劇/i.test(`${title} ${root}`) || /剧情|drama/i.test(genres))
    return "live_action";
  return "unknown";
}
