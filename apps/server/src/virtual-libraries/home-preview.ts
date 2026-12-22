import { privateIdentity } from "./private-access";
import { parameter } from "./query-helpers";

/** A timing hint only. Never grant access or serve a response from this map. */
export function createHomePreviews() {
  const recent = new Map<string, { until: number; seen: Set<string> }>();
  return {
    opened(key: string) {
      recent.delete(key);
      if (recent.size >= 512) recent.delete(recent.keys().next().value!);
      recent.set(key, { until: performance.now() + 30_000, seen: new Set() });
    },
    take(key: string, url: URL, id: string) {
      const session = recent.get(key);
      if (!session) return false;
      if (performance.now() >= session.until) {
        recent.delete(key);
        return false;
      }
      const library = privateIdentity(id);
      if (
        session.seen.has(library) ||
        session.seen.size >= 128 ||
        !/^\/(?:Users\/[^/]+\/)?Items\/?$/i.test(url.pathname) ||
        !/^0+$/.test(parameter(url, "StartIndex") ?? "0") ||
        !/^(?:[1-9]|[1-4]\d|50)$/.test(parameter(url, "Limit") ?? "") ||
        [...url.searchParams.keys()].some((name) => /^(ids|searchterm|anyprovideridequals)$/i.test(name))
      )
        return false;
      session.seen.add(library);
      return true;
    },
  };
}
