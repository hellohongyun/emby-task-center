import type { InventoryCandidate } from "./match";
import type { StoredWork } from "./store";
import { smartWorkOf } from "./identity-cache";
import { tencentMatchingCandidate } from "./live-inventory";
import { normalizeTencentLocalSeason } from "./logical-inventory";

export function tencentWorkInventory(work: StoredWork, item: InventoryCandidate, now: number) {
  const effective = tencentMatchingCandidate(item, now);
  return normalizeTencentLocalSeason(smartWorkOf(work), effective).candidate;
}
