import { and, eq, isNull, isNotNull, ne, notExists, or } from "drizzle-orm";
import type { AppDatabase } from "@emby-task-center/database/client";
import { libraryEpisodes, libraryItems, mediaItems, mediaRoots } from "@emby-task-center/database/schema";
import type { InventoryCandidate } from "./match";
import { inventoryFreshnessIssue, type TencentInventoryPolicy } from "./inventory-policy";

interface MovieTarget {
  rootId?: number;
  libraryItemId?: number;
  embyItemId?: string;
}

/** Movie identity requires a typed movie root or explicit movie metadata, never a title heuristic. */
export function readTencentMovies(
  database: AppDatabase,
  policy?: TencentInventoryPolicy,
  options: { targets?: MovieTarget[] } = {},
): InventoryCandidate[] {
  if (options.targets && !options.targets.length) return [];
  if (options.targets && options.targets.length > 100) {
    const candidates = new Map<string, InventoryCandidate>();
    for (let start = 0; start < options.targets.length; start += 100) {
      for (const candidate of readTencentMovies(database, policy, {
        targets: options.targets.slice(start, start + 100),
      }))
        candidates.set(`${candidate.rootId}:${candidate.libraryItemId}`, candidate);
    }
    return [...candidates.values()];
  }
  const targetFilter = options.targets
    ? or(
        ...options.targets.map((target) =>
          and(
            target.rootId == null ? undefined : eq(libraryItems.mediaRootId, target.rootId),
            target.embyItemId
              ? eq(libraryItems.embyItemId, target.embyItemId)
              : eq(libraryItems.id, target.libraryItemId ?? -1),
          ),
        ),
      )
    : undefined;
  const rows = database
    .select({
      item: {
        id: libraryItems.id,
        embyItemId: libraryItems.embyItemId,
        embySeriesId: libraryItems.embySeriesId,
        sourceTitle: libraryItems.sourceTitle,
        sourceYear: libraryItems.sourceYear,
      },
      root: {
        id: mediaRoots.id,
        mediaType: mediaRoots.mediaType,
        name: mediaRoots.name,
        lastScanStatus: mediaRoots.lastScanStatus,
        lastScannedAt: mediaRoots.lastScannedAt,
      },
      media: {
        title: mediaItems.title,
        releaseYear: mediaItems.releaseYear,
        mediaType: mediaItems.mediaType,
        tmdbId: mediaItems.tmdbId,
        aliases: mediaItems.aliases,
      },
    })
    .from(libraryItems)
    .innerJoin(mediaRoots, eq(libraryItems.mediaRootId, mediaRoots.id))
    .leftJoin(mediaItems, eq(libraryItems.mediaItemId, mediaItems.id))
    .where(
      and(
        targetFilter,
        eq(mediaRoots.enabled, true),
        isNotNull(libraryItems.embyItemId),
        isNull(libraryItems.embySeriesId),
        or(eq(mediaRoots.mediaType, "movie"), eq(mediaItems.mediaType, "movie")),
        or(isNull(mediaItems.mediaType), ne(mediaItems.mediaType, "tv")),
        notExists(
          database
            .select({ id: libraryEpisodes.id })
            .from(libraryEpisodes)
            .where(
              and(
                eq(libraryEpisodes.libraryItemId, libraryItems.id),
                or(
                  isNotNull(libraryEpisodes.parsedSeason),
                  isNotNull(libraryEpisodes.episodeNumber),
                  isNotNull(libraryEpisodes.absoluteEpisodeNumber),
                  ne(libraryEpisodes.numberingMode, "unresolved"),
                ),
              ),
            ),
        ),
      ),
    )
    .all();
  return rows.flatMap(({ item, root, media }) => {
    if (
      !item.embyItemId ||
      item.embySeriesId ||
      media?.mediaType === "tv" ||
      (root.mediaType !== "movie" && media?.mediaType !== "movie")
    )
      return [];
    const freshnessIssue =
      policy && root.lastScanStatus !== "completed"
        ? "Emby 电影库尚未完成有效扫描"
        : inventoryFreshnessIssue(root.lastScannedAt, policy);
    return [
      {
        rootId: root.id,
        libraryItemId: item.id,
        embyItemId: item.embyItemId,
        title: item.sourceTitle || media?.title || "",
        mediaType: "movie" as const,
        year: item.sourceYear ?? media?.releaseYear ?? null,
        tmdbId: media?.tmdbId ?? null,
        rootName: root.name,
        seasons: [],
        episodes: [],
        aliases: media?.aliases ?? [],
        freshnessIssue,
        valid: root.lastScanStatus === "completed" && !!root.lastScannedAt && !freshnessIssue,
      },
    ];
  });
}
