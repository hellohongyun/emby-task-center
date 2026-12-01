import {
  tencentCategories,
  type TencentBoard,
  type TencentBoardEntry,
  type TencentCategory,
  type TencentWorkDetails,
} from "@emby-task-center/contracts/tencent-anime";
import { createTencentFetch, type TencentFetch } from "./fetch";
import { parseSingleFeature } from "./source-feature";
import { classifyTencentExtra } from "./source-extras";
import { createTencentEpisodeCollector } from "./source-parts";
import { createTencentRankSource } from "./rank-source";
import { createTencentSearchSource } from "./search-source";
import { parseVarietyDirectory } from "./variety-source";
import { categoryExtra } from "./category-extras";
import { parseMovieVersions } from "./source-movie-versions";
import { verifiedClipIds } from "./source-clips";
import {
  array,
  children,
  episodeNumber,
  isDirectoryNavigation,
  pageCards,
  parseEpisode,
  parseIntroduction,
  parseJson,
  positive,
  record,
  relatedTencentWorks,
  str,
  validId,
  validDuration,
} from "./parsers";

export interface TencentSource {
  readonly revision?: string;
  readonly boardRevision?: string;
  readonly supportsEmptyBoards?: readonly TencentBoard[];
  readonly supportedCategories?: readonly TencentCategory[];
  fetchBoard(board: TencentBoard, signal?: AbortSignal, category?: TencentCategory): Promise<TencentBoardEntry[]>;
  fetchWork(id: string, signal?: AbortSignal, category?: TencentCategory): Promise<TencentWorkDetails>;
}
const BASE = "https://pbaccess.video.qq.com/";
const PAGE = `${BASE}trpc.vector_layout.page_view.PageService/getPage?video_appid=3000010&vversion_platform=2&vversion_name=8.5.96`;

export function createTencentSource(
  options: { fetch?: TencentFetch; timeoutMs?: number; now?: () => number } = {},
): TencentSource {
  const request = createTencentFetch(options.fetch, options.timeoutMs);
  const now = options.now ?? Date.now;
  const ranks = createTencentRankSource(request, now);
  const search = createTencentSearchSource(request);
  const fetchPage = async (cid: string, context?: string, signal?: AbortSignal) => {
    const operation = context !== undefined;
    return pageCards(
      await request(
        PAGE,
        {
          page_params: {
            ...(operation ? Object.fromEntries(new URLSearchParams(context)) : {}),
            cid,
            page_type: operation ? "detail_operation" : "detail",
            page_id: operation ? "vsite_episode_list" : "detail",
            req_from: "web_vsite",
            new_mark_label_enabled: "1",
          },
          page_bypass_params: {
            params: {
              caller_id: "3000010",
              platform_id: "2",
              ...(operation
                ? {
                    page_type: "detail_operation",
                    page_id: "vsite_episode_list",
                    data_mode: "default",
                    user_mode: "default",
                    new_mark_label_enabled: "1",
                  }
                : {}),
            },
            scene: operation ? "operation" : "desk_detail",
            app_version: "",
            abtest_bypass_id: "",
          },
          page_context: operation ? Object.fromEntries(new URLSearchParams(context)) : {},
        },
        signal,
      ),
    );
  };
  return {
    supportedCategories: tencentCategories,
    revision: "6",
    boardRevision: "categories-v1",
    supportsEmptyBoards: ["hot", "rising", "upcoming"],
    async fetchBoard(board, signal, category = "anime") {
      return board === "search" ? search(category, signal) : ranks(board, signal, category);
    },
    async fetchWork(id, signal, category = "anime") {
      if (!validId(id)) throw new Error("腾讯作品 ID 无效");
      const cards = await fetchPage(id, undefined, signal);
      const details = parseIntroduction(id, cards, category);
      details.relatedWorks = relatedTencentWorks(cards, id);
      if (category === "variety") return parseVarietyDirectory(details, cards, fetchPage, now, signal);
      const intro = record(children(cards.find((c) => c.type === "pc_introduction")!)[0]?.params);
      const awaitingRelease =
        str(intro.tag_text) === "预告片" && cards.some((c) => c.type === "pc_detail_attent_banner");
      const episodeCard = cards.find((c) => c.type === "pc_web_episode_list");
      if (!episodeCard) {
        if (awaitingRelease) details.releaseState = "upcoming";
        return details;
      }
      const params = record(episodeCard.params);
      if (params.tabs && !Array.isArray(parseJson(params.tabs))) throw new Error("腾讯剧集目录分页格式异常");
      const tabs = array(parseJson(params.tabs)).map(record);
      const extraContext = {
        primaryTitle: details.title,
        numberedDirectory:
          (tabs.length > 0 || (details.totalEpisodes != null && details.totalEpisodes > 1)) &&
          children(episodeCard).some((child) => parseEpisode(child, id, now()) !== null),
      };
      if (tabs.length > 100) throw new Error("腾讯剧集目录分页超过上限");
      const clipCandidates = new Set(
        children(episodeCard)
          .filter((child) => {
            const p = record(child.params);
            return (
              ["tv", "documentary"].includes(category) &&
              p.cid === id &&
              p.is_trailer === "0" &&
              validId(str(p.vid)) &&
              !episodeNumber(p) &&
              !classifyTencentExtra(child, id, extraContext) &&
              !categoryExtra(child, id, category, extraContext.numberedDirectory, now())
            );
          })
          .map((child) => str(record(child.params).vid)),
      );
      const clips = clipCandidates.size ? await verifiedClipIds(cards, id, clipCandidates, request, signal) : undefined;
      const extras = new Map<string, NonNullable<ReturnType<typeof classifyTencentExtra>>>();
      for (const child of children(episodeCard)) {
        const extra =
          classifyTencentExtra(child, id, extraContext) ??
          categoryExtra(child, id, category, extraContext.numberedDirectory, now(), clips);
        if (extra) extras.set(extra.id, extra);
      }
      details.excludedExtras = [...extras.values()];
      const feature = tabs.length === 0 ? parseSingleFeature(episodeCard, details, now()) : null;
      const movieVersions = tabs.length === 0 ? parseMovieVersions(episodeCard, details, now()) : null;
      if (movieVersions && !awaitingRelease)
        return {
          ...details,
          ...movieVersions,
          releaseState: "released",
          episodesComplete: true,
          directoryWarning: null,
        };
      if (feature && !awaitingRelease) {
        return { ...details, feature, releaseState: "released", episodesComplete: true, directoryWarning: null };
      }
      const collected = createTencentEpisodeCollector(id, now);
      let complete = tabs.length > 0 || (params.is_all_data === "true" && params.has_next !== "true");
      const warnings = new Set<string>();
      if (category === "movie") warnings.add("电影多条视频的正片、语言版本或剪辑版本尚未完整核实");
      if (!tabs.length && details.totalEpisodes === 1)
        warnings.add("来源标注单集，但未能确认唯一已上线正片视频；可能含特辑、分片或未核实内容");
      const verifyRange = (card: ReturnType<typeof record>, tab: ReturnType<typeof record>) => {
        const numbers = new Set(
          children(card)
            .filter((child) => record(child.params).cid === id)
            .map((child) => episodeNumber(record(child.params)))
            .filter((number): number is number => number !== null),
        );
        const begin = positive(tab.begin),
          end = positive(tab.end);
        if (!numbers.size && children(card).some((child) => record(child.params).cid === id))
          throw new Error("腾讯目录缺少明确集号，无法核实正片分页；故事名或上下分片不推测编号");
        if (
          !begin ||
          !end ||
          end < begin ||
          end - begin > 500 ||
          Array.from({ length: end - begin + 1 }, (_, index) => begin + index).some((number) => !numbers.has(number))
        )
          throw new Error("腾讯剧集目录分页身份不一致，部分集号缺失或分页范围无法核实");
      };
      const collect = (card: ReturnType<typeof record>) => {
        const p = record(card.params);
        if (!tabs.length && (p.is_all_data !== "true" || p.has_next === "true")) complete = false;
        for (const child of children(card)) {
          const identity = record(child.params);
          // The directory also contains explicit links to other seasons/covers (item type 28).
          if (isDirectoryNavigation(child)) continue;
          const extra =
            classifyTencentExtra(child, id, extraContext) ??
            categoryExtra(child, id, category, extraContext.numberedDirectory, now(), clips);
          if (extra) {
            extras.set(extra.id, extra);
            continue;
          }
          if (
            child.type !== "pc_web_episode_list" ||
            identity.cid !== id ||
            !["0", "1"].includes(str(identity.is_trailer))
          ) {
            complete = false;
            warnings.add("部分内容缺少可验证的正片标记或作品身份");
          }
          if (
            identity.is_trailer === "0" &&
            ((!episodeNumber(identity) && !tabs.length) ||
              !validId(str(identity.vid)) ||
              !validDuration(identity.duration))
          ) {
            complete = false;
            warnings.add(
              !episodeNumber(identity)
                ? "部分正片缺少明确集号，不能从故事名推测编号"
                : "部分正片缺少有效视频身份或时长",
            );
          }
          collected.add(child);
        }
      };
      for (const tab of tabs.filter((tab) => tab.selected === true)) verifyRange(episodeCard, tab);
      collect(episodeCard);
      const contexts = new Set<string>();
      for (const tab of tabs) {
        if (tab.selected === true) continue;
        const context = str(tab.page_context);
        if (!context || contexts.has(context) || new URLSearchParams(context).get("cid") !== id) {
          complete = false;
          warnings.add("部分剧集分页身份或游标无法核实");
          continue;
        }
        contexts.add(context);
        const result = (await fetchPage(id, context, signal)).find((c) => c.type === "pc_web_episode_list");
        if (!result || children(result).length === 0) throw new Error("腾讯剧集目录分页不完整");
        // Reject a server that silently returns the first tab for every request.
        verifyRange(result, tab);
        collect(result);
      }
      const logical = collected.finish();
      for (const warning of logical.warnings) {
        warnings.add(warning);
        complete = false;
      }
      details.episodes = logical.episodes;
      details.excludedExtras = [...extras.values()];
      details.episodesComplete = complete && details.episodes.length > 0;
      details.directoryWarning = details.episodesComplete
        ? null
        : [...warnings].join("；") || "腾讯正片目录尚未完整验证";
      if (details.episodes.length) details.releaseState = "released";
      else if (awaitingRelease) details.releaseState = "upcoming";
      return details;
    },
  };
}
