import type { InventoryCandidate } from "./match";

/** A validated full Emby response can bridge the interval before the ordinary scanner catches up. */
export function hasCurrentTencentInventoryRead(item: InventoryCandidate, now: number): boolean {
  return (
    Array.isArray(item.remoteInventory) &&
    item.identityFetchedAt != null &&
    Number.isFinite(item.identityFetchedAt) &&
    (item.inventoryScannedAt == null || item.identityFetchedAt >= item.inventoryScannedAt) &&
    item.identityFetchedAt <= now &&
    now - item.identityFetchedAt < 15 * 60_000
  );
}
export function hasFreshTencentInventory(item: InventoryCandidate, now: number): boolean {
  return item.identityInventoryComplete === true && hasCurrentTencentInventoryRead(item, now);
}
export function tencentMatchingCandidate<T extends InventoryCandidate>(item: T, now: number): T {
  if (!hasFreshTencentInventory(item, now)) return item;
  return {
    ...item,
    seasons: [...new Set([...item.seasons, ...item.remoteInventory!.map((episode) => episode.season)])].sort(
      (a, b) => a - b,
    ),
  };
}
export function tencentLocalEpisodes(item: InventoryCandidate, now: number) {
  return hasFreshTencentInventory(item, now) ? item.remoteInventory! : item.episodes;
}
