import { createHash } from "node:crypto";
import type { FollowSeason } from "./source-types";
import type { TmdbFollowWork } from "./tmdb-source";

type CachedValue = TmdbFollowWork | FollowSeason;

export function createFollowTmdbCache(options: { capacity?: number; ttlMs?: number; now?: () => number } = {}) {
  const entries = new Map<string, { value: CachedValue; expiresAt: number }>();
  const capacity = options.capacity ?? 2_000;
  const ttlMs = options.ttlMs ?? 15 * 60_000;
  const now = options.now ?? Date.now;
  let generation = 0;
  return {
    clear() {
      generation++;
      entries.clear();
    },
    scope(token: string) {
      const namespace = createHash("sha256").update(token).digest("hex");
      const activeGeneration = generation;
      function read(key: string) {
        if (activeGeneration !== generation) return undefined;
        const address = `${namespace}:${key}`;
        const entry = entries.get(address);
        if (!entry) return undefined;
        entries.delete(address);
        if (entry.expiresAt <= now()) return undefined;
        entries.set(address, entry);
        return entry.value;
      }
      function write(key: string, value: CachedValue) {
        if (activeGeneration !== generation || capacity <= 0) return;
        const address = `${namespace}:${key}`;
        entries.delete(address);
        entries.set(address, { value, expiresAt: now() + ttlMs });
        if (entries.size > capacity) {
          const oldest = entries.keys().next().value;
          if (oldest !== undefined) entries.delete(oldest);
        }
      }
      return {
        getWork(key: string) {
          const value = read(`work:${key}`);
          return value && "title" in value ? value : undefined;
        },
        putWork(key: string, work: TmdbFollowWork) {
          write(`work:${key}`, work);
        },
        getSeason(key: string) {
          const value = read(`season:${key}`);
          return value && "seasonNumber" in value ? value : undefined;
        },
        putSeason(key: string, season: FollowSeason) {
          if (season.complete) write(`season:${key}`, season);
        },
      };
    },
  };
}

export type FollowTmdbCache = ReturnType<typeof createFollowTmdbCache>;
