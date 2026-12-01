import type { TencentCategory } from "@emby-task-center/contracts/tencent-anime";

/** Verified in both official category responses and current work introductions. */
export const sourceCategories: Record<TencentCategory, { name: string; videoType: number }> = {
  anime: { name: "动漫", videoType: 3 },
  tv: { name: "电视剧", videoType: 2 },
  movie: { name: "电影", videoType: 1 },
  variety: { name: "综艺", videoType: 10 },
  documentary: { name: "纪录片", videoType: 9 },
};

export function categorySource(category: TencentCategory) {
  const source = Object.hasOwn(sourceCategories, category) ? sourceCategories[category] : undefined;
  if (!source) throw new Error("腾讯作品分类无效");
  return source;
}

/** Omitted anime preserves compatibility with previously stored/default source records. */
export const categoryField = (category: TencentCategory) => (category === "anime" ? {} : { category });
