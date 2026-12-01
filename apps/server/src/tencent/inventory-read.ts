import { eq, sql } from "drizzle-orm";
import type { AppDatabase } from "@emby-task-center/database/client";
import { mediaRoots } from "@emby-task-center/database/schema";
import type { InventoryCandidate, MovieIdentity } from "./match";
import { embyPosterItemId } from "../library/emby-scanner";
import { inventoryFreshnessIssue, type TencentInventoryPolicy } from "./inventory-policy";
import { applyTencentIdentityCache } from "./identity-cache";
import { inventoryContentKind } from "./content-kind";

interface Group {
  libraryItemId: number;
  rootId: number;
  seriesId: string | null;
  title: string;
  year: number | null;
  tmdbId: number | null;
  mediaTitle: string | null;
  originalTitle: string | null;
  aliases: string | null;
  mediaType: string | null;
  genres: string | null;
  hasSeriesId: number;
  hasEpisodes: number;
  seasons: string | null;
}
const cache = new WeakMap<AppDatabase, { key: string; at: number; groups: Group[] }>();
const groupQuery = sql`SELECT MIN(i.id) AS libraryItemId,i.media_root_id AS rootId,
  COALESCE(NULLIF(i.emby_series_id,''),CASE WHEN i.poster_path LIKE 'emby:%' THEN NULLIF(SUBSTR(i.poster_path,6),'') END) AS seriesId,
  COALESCE(NULLIF(i.source_title,''),m.title,'') AS title,COALESCE(i.source_year,m.release_year) AS year,
  m.tmdb_id AS tmdbId,m.title AS mediaTitle,m.original_title AS originalTitle,m.aliases_json AS aliases,m.media_type AS mediaType,
  i.genres_json AS genres,
  MAX(CASE WHEN NULLIF(i.emby_series_id,'') IS NOT NULL THEN 1 ELSE 0 END) AS hasSeriesId,
  MAX(CASE WHEN e.numbering_mode!='unresolved' OR e.episode_number IS NOT NULL OR e.absolute_episode_number IS NOT NULL THEN 1 ELSE 0 END) AS hasEpisodes,
  GROUP_CONCAT(DISTINCT CASE WHEN COALESCE(e.parsed_season,e.physical_season)>0 THEN COALESCE(e.parsed_season,e.physical_season) END) AS seasons
  FROM library_items i JOIN media_roots r ON r.id=i.media_root_id AND r.enabled=1
  LEFT JOIN media_items m ON m.id=i.media_item_id LEFT JOIN library_episodes e ON e.library_item_id=i.id
  GROUP BY r.id,COALESCE(NULLIF(i.emby_series_id,''),CASE WHEN i.poster_path LIKE 'emby:%' THEN NULLIF(SUBSTR(i.poster_path,6),'') END,'item:'||i.id)`;

function aliases(row: Group): string[] {
  let saved: unknown = [];
  try {
    saved = JSON.parse(row.aliases ?? "[]");
  } catch {
    /* The authoritative titles remain usable. */
  }
  return [row.mediaTitle, row.originalTitle, ...(Array.isArray(saved) ? saved : [])].filter(
    (name): name is string => typeof name === "string" && !!name,
  );
}

export function readTencentInventory(
  database: AppDatabase,
  policy?: TencentInventoryPolicy,
  options: { episodes?: boolean; cache?: boolean; now?: number } = {},
) {
  const allRoots = database.select().from(mediaRoots).where(eq(mediaRoots.enabled, true)).all();
  const roots = allRoots.filter((root) => root.mediaType !== "movie");
  const rootMap = new Map(allRoots.map((root) => [root.id, root]));
  const key = JSON.stringify(allRoots);
  const cached = options.cache ? cache.get(database) : undefined;
  let groups = cached?.key === key && Date.now() - cached.at < 30_000 ? cached.groups : undefined;
  if (!groups) {
    groups = database.all<Group>(groupQuery);
    if (options.cache) cache.set(database, { key, at: Date.now(), groups });
  }
  const items: InventoryCandidate[] = [];
  const movies: MovieIdentity[] = [];
  for (const row of groups) {
    const root = rootMap.get(row.rootId);
    if (!root) continue;
    const names = aliases(row);
    // A poster reference alone is not evidence that an unknown mixed-library item is a Series.
    if (
      root.mediaType === "movie" ||
      row.mediaType === "movie" ||
      (!row.hasEpisodes && row.mediaType !== "tv" && !row.hasSeriesId)
    ) {
      movies.push({
        tmdbId: row.tmdbId,
        valid:
          root.lastScanStatus === "completed" &&
          !!root.lastScannedAt &&
          !inventoryFreshnessIssue(root.lastScannedAt, policy),
        title: row.title,
        year: row.year,
        aliases: names,
        libraryItemId: row.libraryItemId,
        rootId: row.rootId,
        mediaType:
          (root.mediaType === "movie" || row.mediaType === "movie") &&
          row.mediaType !== "tv" &&
          !row.hasSeriesId &&
          !row.hasEpisodes
            ? "movie"
            : "unknown",
      });
      continue;
    }
    items.push({
      rootId: root.id,
      inventoryScannedAt: root.lastScannedAt ? Date.parse(root.lastScannedAt) : undefined,
      mediaType: "tv",
      libraryItemId: row.libraryItemId,
      embyItemId: row.seriesId,
      title: row.title,
      year: row.year,
      tmdbId: row.tmdbId,
      rootName: root.name,
      seasons: [
        ...new Set(
          (row.seasons ?? "")
            .split(",")
            .map(Number)
            .filter((n) => Number.isInteger(n) && n > 0),
        ),
      ].sort((a, b) => a - b),
      episodes: [],
      aliases: names,
      contentKind: inventoryContentKind(row.title, root.name, row.genres ?? ""),
      valid:
        root.lastScanStatus === "completed" &&
        !!root.lastScannedAt &&
        !inventoryFreshnessIssue(root.lastScannedAt, policy),
      freshnessIssue:
        policy && root.lastScanStatus !== "completed"
          ? "Emby 媒体库尚未完成有效扫描，暂不判断缺失"
          : inventoryFreshnessIssue(root.lastScannedAt, policy),
    });
  }
  applyTencentIdentityCache(database, items, policy?.now ?? options.now ?? Date.now());
  if (options.episodes !== false)
    hydrateTencentEpisodes(
      database,
      items,
      items.map((item) => item.libraryItemId),
    );
  return {
    items,
    movies,
    state: {
      enabled: policy?.enabled !== false,
      lastScannedAt:
        allRoots.length &&
        allRoots.every((root) => root.lastScannedAt && Number.isFinite(Date.parse(root.lastScannedAt)))
          ? allRoots.map((root) => root.lastScannedAt!).sort((a, b) => Date.parse(a) - Date.parse(b))[0]
          : null,
      stale:
        !allRoots.length ||
        allRoots.some(
          (root) =>
            root.lastScanStatus !== "completed" ||
            !root.lastScannedAt ||
            !!inventoryFreshnessIssue(root.lastScannedAt, policy),
        ),
    },
    ready:
      roots.length > 0 &&
      roots.every(
        (root) =>
          root.lastScanStatus === "completed" &&
          !!root.lastScannedAt &&
          !inventoryFreshnessIssue(root.lastScannedAt, policy),
      ) &&
      items.length > 0,
  };
}

export function hydrateTencentEpisodes(database: AppDatabase, items: InventoryCandidate[], ids: number[]) {
  const wanted = new Set(ids);
  const selected = items.filter((item) => wanted.has(item.libraryItemId));
  if (!selected.length) return;
  const key = (root: number | undefined, id: string | null, anchor: number) => `${root}:${id ?? `item:${anchor}`}`;
  const targets = new Map(selected.map((item) => [key(item.rootId, item.embyItemId, item.libraryItemId), item]));
  for (const item of selected) item.episodes = [];
  // Batch the predicates, keeping a hard bound on SQLite expression depth and bind count.
  for (let offset = 0; offset < selected.length; offset += 100) {
    const filters = selected
      .slice(offset, offset + 100)
      .map((item) =>
        item.embyItemId
          ? sql`(i.media_root_id=${item.rootId} AND (i.emby_series_id=${item.embyItemId} OR ((i.emby_series_id IS NULL OR i.emby_series_id='') AND i.poster_path=${`emby:${item.embyItemId}`})))`
          : sql`i.id=${item.libraryItemId}`,
      );
    const rows = database.all<{
      id: number;
      rootId: number;
      seriesId: string | null;
      posterPath: string | null;
      season: number | null;
      number: number | null;
    }>(sql`
      SELECT i.id,i.media_root_id AS rootId,i.emby_series_id AS seriesId,i.poster_path AS posterPath,
        COALESCE(e.parsed_season,e.physical_season) AS season,e.episode_number AS number
      FROM library_items i JOIN library_episodes e ON e.library_item_id=i.id
      JOIN media_roots r ON r.id=i.media_root_id AND r.enabled=1
      WHERE ${sql.join(filters, sql` OR `)}`);
    for (const row of rows)
      targets
        .get(key(row.rootId, row.seriesId || embyPosterItemId(row.posterPath), row.id))
        ?.episodes.push({ season: row.season, number: row.number });
  }
}
