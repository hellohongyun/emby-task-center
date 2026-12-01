import { eq } from "drizzle-orm";
import type { AppDatabase } from "@emby-task-center/database/client";
import { submissionUsers } from "@emby-task-center/database/schema";
import type { TencentCategory } from "@emby-task-center/contracts/tencent-anime";
import type { MarketLibrary, MarketLibraryDetails } from "@emby-task-center/contracts/virtual-library-market";
import type {
  TencentSystemLibraryDetails,
  TencentSystemViewer,
  TencentSystemWork,
} from "@emby-task-center/contracts/tencent-system-library";
import { catalogJson, upstreamLibraryConfiguration } from "../upstream-library-catalog";
import { createVirtualLibraryMarketService, MarketError, type MarketActor } from "../market-service";
import { fetchImage } from "../../util/image-request";
import { targetUrl } from "../proxy-transport";
import { readTencentSystemEntries, readTencentSystemState } from "./store";
import { summaryOf } from "./summary";
import { tencentSystemLibraryKey } from "./keys";

const previewImageTypes = ["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "image/bmp"];

type Item = Record<string, unknown>;

interface ViewerIdentity {
  scope: "account" | "server";
  embyUserId: string | null;
  reason: string | null;
}

/**
 * 市场详情的腾讯系统库读取层：快照是共享的服务器资料，可播放关联与数量在这里按当前查看账号重新过滤。
 * 不写入订阅、不触发腾讯采集，也不在每次播放器请求时执行全量匹配。
 */
export function createTencentSystemPreview(database: AppDatabase, fetcher: typeof fetch = fetch) {
  const market = createVirtualLibraryMarketService(database);
  function viewer(actor: MarketActor): ViewerIdentity {
    if (actor.memberId === undefined)
      return { scope: "server", embyUserId: market.readDefaults().adminEmbyUserId, reason: null };
    const member = database.select().from(submissionUsers).where(eq(submissionUsers.id, actor.memberId)).get();
    return member?.embyUserId
      ? { scope: "account", embyUserId: member.embyUserId, reason: null }
      : { scope: "account", embyUserId: null, reason: "emby_account_required" };
  }
  async function visibleEmbyItems(
    embyUserId: string,
    ids: string[],
  ): Promise<{ ok: true; visible: Set<string> } | { ok: false; reason: string }> {
    const config = upstreamLibraryConfiguration(database);
    if (!config.upstream || !config.apiKey) return { ok: false, reason: "emby_not_configured" };
    const visible = new Set<string>();
    for (let offset = 0; offset < ids.length; offset += 100) {
      const batch = ids.slice(offset, offset + 100);
      const query = new URLSearchParams({
        Ids: batch.join(","),
        Recursive: "true",
        Fields: "ProductionYear",
        EnableTotalRecordCount: "false",
        Limit: String(batch.length + 20),
      });
      let body: Item;
      try {
        body = (await catalogJson(
          config.upstream,
          `Users/${encodeURIComponent(embyUserId)}/Items?${query}`,
          config.apiKey,
          fetcher,
        )) as Item;
      } catch {
        return { ok: false, reason: "viewer_catalog_unavailable" };
      }
      if (!body || !Array.isArray(body.Items)) return { ok: false, reason: "viewer_catalog_unavailable" };
      const requested = new Set(batch);
      for (const item of body.Items as Item[])
        if (typeof item?.Id === "string" && requested.has(item.Id)) visible.add(item.Id);
    }
    return { ok: true, visible };
  }
  /** 账号级结果不携带服务器库存细节：不可见作品不能借数量或缺集信息泄露隐藏库存。 */
  function withoutInventory(work: TencentSystemWork): TencentSystemWork {
    return {
      ...work,
      holdingEpisodeCount: 0,
      missingEpisodeCount: 0,
      waitingEpisodeCount: 0,
      pendingEpisodeCount: 0,
      missingEpisodeLabels: [],
      sourceAvailability: null,
    };
  }
  function filteredWork(
    work: TencentSystemWork,
    options: { serverScope: boolean; visible?: Set<string>; failure?: string | null },
  ): TencentSystemWork {
    const strip = { ...work };
    delete (strip as { playerItemIds?: unknown }).playerItemIds;
    if (options.serverScope) {
      return { ...strip, posterEmbyItemId: work.mappings.find((mapping) => mapping.playable)?.embyItemId ?? null };
    }
    if (!options.visible) {
      const keep = !["playable", "partial"].includes(work.playback);
      return {
        ...withoutInventory(strip),
        playback: keep ? work.playback : "pending",
        playbackReason: keep
          ? work.playbackReason
          : options.failure === "emby_not_configured"
            ? "未配置 Emby，无法确认当前账号的可播放内容"
            : "暂时无法确认当前账号的可播放内容",
        mappings: [],
        posterEmbyItemId: null,
      };
    }
    const mappings = work.mappings
      .filter((mapping) => mapping.playable && options.visible!.has(mapping.embyItemId))
      .map((mapping) => ({ ...mapping, playable: true }));
    if (mappings.length) return { ...strip, mappings, posterEmbyItemId: mappings[0]!.embyItemId };
    const playable = ["playable", "partial"].includes(work.playback);
    return {
      ...withoutInventory(strip),
      playback: playable ? "unavailable" : work.playback,
      playbackReason: playable ? "当前账号暂无可播放内容" : work.playbackReason,
      mappings: [],
      posterEmbyItemId: null,
    };
  }
  async function details(
    actor: MarketActor,
    library: MarketLibrary,
    params: { startIndex: number; limit: number; category?: TencentCategory },
  ): Promise<MarketLibraryDetails> {
    const state = readTencentSystemState(database, library.id);
    const key = tencentSystemLibraryKey(library);
    const summary = summaryOf(state, Date.now(), key);
    const all = readTencentSystemEntries(database, library.id);
    const scoped = params.category
      ? all.filter((entry) => entry.ranks.some((rank) => rank.category === params.category))
      : all;
    const total = scoped.length;
    const page = scoped.slice(params.startIndex, params.startIndex + params.limit);
    const identity = viewer(actor);
    const serverScope = actor.memberId === undefined;
    let visible: Set<string> | undefined;
    let failure: string | null = identity.reason;
    if (!serverScope && identity.embyUserId) {
      const ids = [...new Set(all.flatMap((entry) => entry.playerItemIds))];
      const result = await visibleEmbyItems(identity.embyUserId, ids);
      if (result.ok) visible = result.visible;
      else failure = result.reason;
    }
    const works = page.map((entry) => filteredWork(entry, { serverScope, visible, failure }));
    let viewerResult: TencentSystemViewer;
    if (serverScope) {
      viewerResult = {
        scope: "server",
        available: !!identity.embyUserId,
        reason: null,
        playableWorkCount: null,
        playableEntryCount: null,
      };
    } else if (!visible) {
      viewerResult = {
        scope: "account",
        available: false,
        reason: failure,
        playableWorkCount: null,
        playableEntryCount: null,
      };
    } else {
      const playableWorkCount = all.filter(
        (entry) =>
          ["playable", "partial"].includes(entry.playback) &&
          entry.mappings.some((mapping) => mapping.playable && visible!.has(mapping.embyItemId)),
      ).length;
      const playableEntryCount = all
        .flatMap((entry) => entry.playerItemIds)
        .filter((id, index, values) => values.indexOf(id) === index && visible!.has(id)).length;
      viewerResult = {
        scope: "account",
        available: true,
        reason: null,
        playableWorkCount,
        playableEntryCount,
      };
    }
    const tencent: TencentSystemLibraryDetails = {
      ...summary,
      works,
      total,
      startIndex: params.startIndex,
      limit: params.limit,
      viewer: viewerResult,
    };
    return { library, items: [], total, startIndex: params.startIndex, limit: params.limit, tencent };
  }
  async function poster(actor: MarketActor, library: MarketLibrary, itemId: string, signal: AbortSignal) {
    const entries = readTencentSystemEntries(database, library.id);
    const work = entries.find(
      (entry) =>
        entry.playerItemIds.includes(itemId) || entry.mappings.some((mapping) => mapping.embyItemId === itemId),
    );
    if (!work) throw new MarketError(404, "virtual_library_item_not_found");
    const identity = viewer(actor);
    if (actor.memberId !== undefined) {
      if (!identity.embyUserId) throw new MarketError(403, "emby_account_required");
      const result = await visibleEmbyItems(identity.embyUserId, [itemId]);
      if (!result.ok) throw new MarketError(503, result.reason);
      if (!result.visible.has(itemId)) throw new MarketError(404, "virtual_library_item_not_found");
    }
    const config = upstreamLibraryConfiguration(database);
    const root = config.native || config.upstream;
    if (!root || !config.apiKey) throw new MarketError(404, "poster_not_found");
    const url = targetUrl(root, `/emby/Items/${encodeURIComponent(itemId)}/Images/Primary`).href;
    let image;
    try {
      image = await fetchImage(url, {
        headers: { "X-Emby-Token": config.apiKey },
        signal,
        timeoutMs: 5000,
        maxBytes: 5 * 1024 * 1024,
        allowUrl: (target) => target === url,
      });
    } catch {
      throw new MarketError(404, "poster_not_found");
    }
    if (!previewImageTypes.includes(image.contentType.split(";")[0].trim().toLowerCase()))
      throw new MarketError(404, "poster_not_found");
    return image;
  }
  return { details, poster };
}
