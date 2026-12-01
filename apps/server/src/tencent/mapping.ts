import type { AppDatabase } from "@emby-task-center/database/client";
import {
  tencentAnimeMatchSchema,
  type TencentAnimeMatch,
  type TencentAnimeMatchInput,
  type TencentMappingSegmentInput,
} from "@emby-task-center/contracts/tencent-anime";
import type { InventoryCandidate } from "./match";
import { readTencentInventory } from "./match";
import { bumpTencentMatchRevision } from "./match-revision";
import { createTencentStore } from "./store";
import { readTencentMovies } from "./movie-inventory";
import { isTencentCompilation } from "./work-version";

interface StableIdentity {
  rootId?: number;
  embyItemId?: string;
  tmdbId?: number;
  title?: string;
  year?: number | null;
}
export interface StoredMappingSegment extends TencentMappingSegmentInput, StableIdentity {}
export type StoredTencentBinding = Omit<TencentAnimeMatchInput, "segments"> &
  StableIdentity & { segments?: StoredMappingSegment[] };

function findIdentity(saved: StableIdentity & { libraryItemId?: number }, inventory: InventoryCandidate[]) {
  const scoped = inventory.filter((item) => saved.rootId == null || item.rootId === saved.rootId);
  let candidates = scoped.filter((item) =>
    saved.embyItemId ? item.embyItemId === saved.embyItemId : item.libraryItemId === saved.libraryItemId,
  );
  if (!candidates.length && saved.tmdbId && saved.title)
    candidates = scoped.filter(
      (item) => item.tmdbId === saved.tmdbId && item.title === saved.title && item.year === saved.year,
    );
  return candidates.length === 1 ? candidates[0] : undefined;
}

export function resolveTencentSegments(
  binding: StoredTencentBinding,
  inventory: InventoryCandidate[],
): TencentAnimeMatch {
  const segments = binding.segments!.map((saved) => {
    const item = findIdentity(saved, inventory);
    const available = !!item?.embyItemId && item.valid && item.seasons.includes(saved.season);
    return {
      libraryItemId: item?.libraryItemId ?? saved.libraryItemId,
      season: saved.season,
      sourceStart: saved.sourceStart,
      sourceEnd: saved.sourceEnd,
      episodeOffset: saved.episodeOffset,
      embyItemId: item?.embyItemId ?? saved.embyItemId ?? null,
      title: item?.title ?? saved.title ?? null,
      rootName: item?.rootName,
      available,
    };
  });
  const first = segments[0];
  const ready = segments.every((segment) => segment.available);
  return {
    mode: "manual",
    state: ready ? "matched" : "unavailable",
    libraryItemId: first.libraryItemId,
    embyItemId: first.embyItemId ?? null,
    title: first.title ?? null,
    season: first.season,
    episodeOffset: first.episodeOffset,
    candidates: [],
    segments,
    reason: ready ? null : "部分区间的 Emby 作品、媒体库或分季已不可用，请检查关联",
  };
}

function stable(candidate: InventoryCandidate): StableIdentity {
  return {
    rootId: candidate.rootId,
    embyItemId: candidate.embyItemId!,
    tmdbId: candidate.tmdbId ?? undefined,
    title: candidate.title,
    year: candidate.year,
  };
}

export function saveTencentBinding(database: AppDatabase, id: string, input: TencentAnimeMatchInput) {
  const binding = tencentAnimeMatchSchema.parse(input);
  return database.transaction(
    () => {
      const store = createTencentStore(database);
      const work = store.works().find((row) => row.details.id === id);
      if (!work) throw new Error("tencent_work_not_found");
      if (isTencentCompilation(work.details.title)) throw new Error("tencent_compilation_excluded");
      // 关联版本与本条写入同事务：提交成功才产生系统库失效信号，回滚或校验失败不递增。
      const persist = (row: typeof work) => {
        store.write(row);
        bumpTencentMatchRevision(database);
      };
      if (binding.mode !== "manual") {
        work.binding = binding;
        persist(work);
        return;
      }
      if (binding.targetType === "movie") {
        const candidate = readTencentMovies(database).find((item) => item.libraryItemId === binding.libraryItemId);
        if (!candidate?.valid || !candidate.embyItemId) throw new Error("invalid_emby_binding");
        work.binding = { ...binding, ...stable(candidate) };
        persist(work);
        return;
      }
      const inventory = readTencentInventory(database, undefined, { episodes: false }).items;
      const validate = (libraryItemId: number, season: number) => {
        const candidate = inventory.find((row) => row.libraryItemId === libraryItemId);
        if (!candidate?.valid || !candidate.embyItemId || !candidate.seasons.includes(season))
          throw new Error("invalid_emby_binding");
        return candidate;
      };
      if (binding.segments) {
        const segments = binding.segments.map((segment) => ({
          ...segment,
          ...stable(validate(segment.libraryItemId, segment.season)),
        }));
        for (const [index, segment] of segments.entries()) {
          const start = segment.sourceStart + segment.episodeOffset;
          const end = segment.sourceEnd == null ? Infinity : segment.sourceEnd + segment.episodeOffset;
          if (
            segments
              .slice(0, index)
              .some(
                (other) =>
                  other.rootId === segment.rootId &&
                  other.embyItemId === segment.embyItemId &&
                  other.season === segment.season &&
                  start <= (other.sourceEnd == null ? Infinity : other.sourceEnd + other.episodeOffset) &&
                  other.sourceStart + other.episodeOffset <= end,
              )
          )
            throw new Error("invalid_emby_binding");
        }
        work.binding = {
          ...binding,
          segments,
        };
      } else {
        work.binding = { ...binding, ...stable(validate(binding.libraryItemId!, binding.season!)) };
      }
      persist(work);
    },
    { behavior: "immediate" },
  );
}
