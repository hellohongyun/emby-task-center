import { eq } from "drizzle-orm";
import type { AppDatabase } from "@emby-task-center/database/client";
import { tencentAnimeBoards, tencentAnimeSettings, tencentAnimeWorks } from "@emby-task-center/database/schema";
import {
  defaultTencentAnimeSettings,
  tencentAnimeSettingsSchema,
  tencentBoards,
  type TencentAnimeSettings,
  type TencentBoard,
  type TencentBoardEntry,
  type TencentBoardStatus,
  type TencentCategory,
  type TencentRank,
  type TencentWorkDetails,
} from "@emby-task-center/contracts/tencent-anime";
import type { StoredTencentBinding } from "./mapping";
import { tencentEpisodeSeenKey, tencentPartSeenKey } from "./directory-scope";

export interface StoredWork {
  sourceRevision?: string;
  details: TencentWorkDetails;
  ranks: TencentRank[];
  firstSeenAt: string;
  lastSeenAt: string;
  detailFetchedAt: string | null;
  detailAttemptAt: string | null;
  detailError: string | null;
  detailFailures?: number;
  featureFirstSeenAt?: string;
  verifiedDetails?: TencentWorkDetails;
  episodeFirstSeen: Record<string, string>;
  binding: StoredTencentBinding;
}

export function createTencentStore(database: AppDatabase) {
  const get = (id: string): StoredWork | undefined => {
    const row = database.select().from(tencentAnimeWorks).where(eq(tencentAnimeWorks.id, id)).get();
    return row ? (JSON.parse(row.payload) as StoredWork) : undefined;
  };
  const works = () =>
    database
      .select()
      .from(tencentAnimeWorks)
      .all()
      .map((row) => JSON.parse(row.payload) as StoredWork);
  const write = (work: StoredWork) =>
    database
      .insert(tencentAnimeWorks)
      .values({ id: work.details.id, payload: JSON.stringify(work) })
      .onConflictDoUpdate({ target: tencentAnimeWorks.id, set: { payload: JSON.stringify(work) } })
      .run();
  const boards = (category: TencentCategory = "anime"): TencentBoardStatus[] => {
    const saved = database
      .select()
      .from(tencentAnimeBoards)
      .all()
      .map((row) => JSON.parse(row.payload) as TencentBoardStatus);
    return tencentBoards.map(
      (board) =>
        saved.find((row) => row.board === board && (row.category ?? "anime") === category) ?? {
          board,
          category,
          lastAttemptAt: null,
          lastSuccessAt: null,
          error: null,
          count: 0,
        },
    );
  };
  const writeBoard = (state: TencentBoardStatus) =>
    database
      .insert(tencentAnimeBoards)
      .values({
        board: !state.category || state.category === "anime" ? state.board : `${state.category}:${state.board}`,
        payload: JSON.stringify(state),
      })
      .onConflictDoUpdate({ target: tencentAnimeBoards.board, set: { payload: JSON.stringify(state) } })
      .run();
  return {
    get,
    works,
    write,
    boards,
    settings(): TencentAnimeSettings {
      const saved = database.select().from(tencentAnimeSettings).where(eq(tencentAnimeSettings.id, 1)).get();
      return saved ? tencentAnimeSettingsSchema.parse(JSON.parse(saved.payload)) : { ...defaultTencentAnimeSettings };
    },
    updateSettings(settings: TencentAnimeSettings) {
      database
        .insert(tencentAnimeSettings)
        .values({ id: 1, payload: JSON.stringify(settings) })
        .onConflictDoUpdate({ target: tencentAnimeSettings.id, set: { payload: JSON.stringify(settings) } })
        .run();
      return settings;
    },
    boardFailure(
      board: TencentBoard,
      at: string,
      error: string,
      sourceRevision?: string,
      category: TencentCategory = "anime",
      unsupported = false,
    ) {
      const previous = boards(category).find((row) => row.board === board)!;
      writeBoard({
        ...previous,
        category,
        lastAttemptAt: at,
        error,
        unsupported,
        sourceRevision: sourceRevision ?? previous.sourceRevision,
      });
    },
    boardSuccess(
      board: TencentBoard,
      entries: TencentBoardEntry[],
      at: string,
      sourceRevision?: string,
      category: TencentCategory = "anime",
    ) {
      const identities = new Set<string>();
      for (const entry of entries) {
        if (!entry.id?.trim() || entry.id !== entry.id.trim() || !Number.isInteger(entry.rank) || entry.rank < 1)
          throw new Error("腾讯榜单作品身份或排名无效，保留上次完整榜单");
        if (identities.has(entry.id)) throw new Error("腾讯榜单包含重复作品身份，保留上次完整榜单");
        identities.add(entry.id);
      }
      database.transaction(
        () => {
          const all = new Map(works().map((work) => [work.details.id, work]));
          const previousRanks = new Map(
            [...all.values()].map((work) => [
              work.details.id,
              work.ranks.find((rank) => rank.board === board && (rank.category ?? "anime") === category && rank.current)
                ?.rank,
            ]),
          );
          for (const work of all.values()) {
            for (const rank of work.ranks)
              if (rank.board === board && (rank.category ?? "anime") === category) rank.current = false;
          }
          for (const entry of entries) {
            const work = all.get(entry.id) ?? {
              details: {
                ...entry,
                category: entry.category ?? category,
                overview: "",
                tmdbId: null,
                releaseState: "unknown" as const,
                episodes: [],
                episodesComplete: false,
                totalEpisodes: null,
                updateText: null,
              },
              ranks: [],
              firstSeenAt: at,
              lastSeenAt: at,
              detailFetchedAt: null,
              detailAttemptAt: null,
              detailError: null,
              episodeFirstSeen: {},
              binding: { mode: "auto" as const, episodeOffset: 0 },
            };
            work.ranks = work.ranks.filter((rank) => rank.board !== board || (rank.category ?? "anime") !== category);
            work.ranks.push({
              board,
              category,
              rank: entry.rank,
              previousRank: previousRanks.get(entry.id) ?? null,
              current: true,
              seenAt: at,
            });
            work.lastSeenAt = at;
            all.set(entry.id, work);
          }
          for (const work of all.values()) write(work);
          writeBoard({
            board,
            category,
            lastAttemptAt: at,
            lastSuccessAt: at,
            error: null,
            unsupported: false,
            count: entries.length,
            sourceRevision,
          });
        },
        { behavior: "immediate" },
      );
    },
    detailSuccess(work: StoredWork, details: TencentWorkDetails, at: string, sourceRevision?: string) {
      database.transaction(
        () => {
          // Preserve administrator changes made while the HTTP request was in flight.
          const latest = get(work.details.id) ?? work;
          details = { ...details, category: details.category ?? latest.details.category ?? "anime" };
          if (sourceRevision) latest.sourceRevision = sourceRevision;
          const verified = latest.verifiedDetails ?? (latest.details.episodesComplete ? latest.details : undefined);
          const sameScope = verified?.directoryScope?.year === details.directoryScope?.year;
          if (
            sameScope &&
            latest.details.releaseState === "released" &&
            latest.details.episodes.length &&
            details.releaseState === "upcoming"
          ) {
            write({
              ...latest,
              detailAttemptAt: at,
              detailFailures: (latest.detailFailures ?? 0) + 1,
              detailError: "腾讯上线状态发生异常变化，保留上次有效资料",
            });
            return;
          }
          for (const episode of details.episodes) {
            latest.episodeFirstSeen[tencentEpisodeSeenKey(details, episode.number)] ??= at;
            for (const part of episode.parts ?? [])
              latest.episodeFirstSeen[tencentPartSeenKey(details, episode, part.id)] ??= at;
          }
          if (details.feature && details.episodesComplete && details.releaseState === "released")
            latest.featureFirstSeenAt ??=
              latest.details.feature && latest.details.episodesComplete ? (latest.detailFetchedAt ?? at) : at;
          // A partial source response must not overwrite a previously verified directory.
          latest.details =
            !details.episodesComplete && verified && sameScope
              ? {
                  ...details,
                  feature: verified.feature,
                  featureVersions: verified.featureVersions,
                  episodes: verified.episodes,
                  episodesComplete: false,
                }
              : details;
          latest.verifiedDetails = details.episodesComplete ? details : verified;
          latest.detailFetchedAt = at;
          latest.detailAttemptAt = at;
          latest.detailError =
            details.episodesComplete || details.releaseState === "upcoming"
              ? null
              : details.directoryWarning || "腾讯正片目录尚未完整验证";
          latest.detailFailures = latest.detailError ? (latest.detailFailures ?? 0) + 1 : 0;
          write(latest);
        },
        { behavior: "immediate" },
      );
    },
    detailFailure(work: StoredWork, at: string, error: string, sourceRevision?: string) {
      database.transaction(
        () => {
          const latest = get(work.details.id) ?? work;
          write({
            ...latest,
            detailAttemptAt: at,
            sourceRevision: sourceRevision ?? latest.sourceRevision,
            detailError: error,
            detailFailures: (latest.detailFailures ?? 0) + 1,
          });
        },
        { behavior: "immediate" },
      );
    },
  };
}
