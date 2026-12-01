import type { TencentCategory } from "@emby-task-center/contracts/tencent-anime";
import type { StoredWork } from "./store";

/** Share a finite detail budget across categories, preserving oldest-attempt-first within each. */
export function tencentDetailQueue(
  works: StoredWork[],
  categories: readonly TencentCategory[],
  limit = 24,
): StoredWork[] {
  const queues = categories.map((category) =>
    works
      .filter((work) => (work.details.category ?? "anime") === category)
      .sort(
        (a, b) =>
          (a.detailAttemptAt ?? "").localeCompare(b.detailAttemptAt ?? "") || a.details.id.localeCompare(b.details.id),
      ),
  );
  const selected: StoredWork[] = [];
  while (selected.length < limit) {
    let advanced = false;
    for (const queue of queues) {
      const next = queue.shift();
      if (next) {
        selected.push(next);
        advanced = true;
      }
      if (selected.length === limit) break;
    }
    if (!advanced) break;
  }
  return selected;
}
