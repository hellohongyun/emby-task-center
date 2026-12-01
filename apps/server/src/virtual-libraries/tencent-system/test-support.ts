import type { TencentBoard, TencentCategory } from "@emby-task-center/contracts/tencent-anime";
import type { TencentAnimeWork, TencentBoardStatusSnapshot, TencentCategorySnapshot } from "./types";

export interface FakeEpisode {
  number: number;
  label?: string;
}

export interface FakeWorkOptions {
  id: string;
  title: string;
  year?: number | null;
  category?: TencentCategory;
  ranks: Array<{ category?: TencentCategory; rank: number; current?: boolean; board?: TencentBoard }>;
  match?: Partial<TencentAnimeWork["match"]>;
  availability?: Partial<TencentAnimeWork["availability"]>;
  releaseState?: TencentAnimeWork["releaseState"];
  detailError?: string | null;
  episodes?: Array<number | FakeEpisode>;
  feature?: boolean;
  totalEpisodes?: number | null;
  directoryScope?: { year: number; label: string };
}

const boards: TencentBoard[] = ["hot", "search", "rising", "upcoming"];

export function fakeWork(options: FakeWorkOptions): TencentAnimeWork {
  const episodes = (options.episodes ?? []).map((value) =>
    typeof value === "number" ? { number: value } : { ...value },
  );
  return {
    id: options.id,
    title: options.title,
    year: options.year ?? null,
    category: options.category ?? "tv",
    ...(options.directoryScope ? { directoryScope: options.directoryScope } : {}),
    releaseState: options.releaseState ?? "released",
    detailError: options.detailError ?? null,
    episodes: episodes.map((episode) => ({
      id: `${options.id}-v${episode.number}`,
      number: episode.number,
      title: episode.label ?? `${options.title} 第${episode.number}集`,
      access: "free" as const,
      availableAt: null,
      ...(episode.label ? { label: episode.label } : {}),
    })),
    ...(options.feature
      ? {
          feature: {
            id: `${options.id}-feature`,
            title: options.title,
            access: "free" as const,
            availableAt: null,
          },
        }
      : {}),
    totalEpisodes: options.totalEpisodes ?? (episodes.length || null),
    ranks: options.ranks.map((rank) => ({
      board: rank.board ?? "hot",
      ...(rank.category ? { category: rank.category } : {}),
      rank: rank.rank,
      current: rank.current ?? true,
    })),
    match: {
      state: "matched",
      mode: "auto",
      targetType: "series",
      embyItemId: `${options.id}-series`,
      title: `${options.title}（Emby）`,
      season: 1,
      episodeOffset: 0,
      reason: null,
      ...options.match,
    },
    availability: {
      status: "available",
      missingEpisodes: [],
      waitingEpisodes: [],
      localEpisodeNumbers: episodes.map((episode) => episode.number),
      reason: null,
      ...options.availability,
    },
  };
}

export function fakeSnapshots(
  works: TencentAnimeWork[],
  options: {
    boards?: Partial<Record<TencentCategory, Partial<Record<TencentBoard, Partial<TencentBoardStatusSnapshot>>>>>;
    now?: string;
  } = {},
): TencentCategorySnapshot[] {
  const now = options.now ?? "2026-01-01T00:00:00.000Z";
  const categories: TencentCategory[] = ["anime", "tv", "movie", "variety", "documentary"];
  return categories.map((category) => ({
    category,
    items: works.filter((work) => work.ranks.some((rank) => (rank.category ?? "anime") === category && rank.current)),
    boards: boards.map((board) => {
      const override = options.boards?.[category]?.[board] ?? {};
      const unsupported =
        override.unsupported ??
        ((board === "rising" && category === "documentary") ||
          (board === "rising" && category === "movie") ||
          (board === "upcoming" && category === "documentary"));
      return {
        board,
        unsupported,
        lastSuccessAt: unsupported ? null : override.lastSuccessAt !== undefined ? override.lastSuccessAt : now,
        lastAttemptAt: override.lastAttemptAt ?? now,
        error: override.error ?? null,
      };
    }),
    settings: { boardIntervalMinutes: 30 },
  }));
}
