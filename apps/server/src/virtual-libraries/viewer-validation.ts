import { createHash } from "node:crypto";
import { upstreamJson, type ProxyTarget } from "./proxy-transport";
import { privateIdentity, validatePrivateUser } from "./private-access";
import type { QueryUpstream, UpstreamJson } from "./query-helpers";

interface Pending {
  controller: AbortController;
  task: Promise<UpstreamJson>;
  readers: number;
  started: number;
}

/** Share only concurrent credential checks. Each request still checks its own UserId claims and market access. */
export function createViewerValidation() {
  const pending = new Map<string, Pending>();

  async function read(context: ProxyTarget, target: URL, timeout: number | undefined, onJoin: () => void) {
    const { request, signal } = context;
    signal.throwIfAborted();
    // Include the entire header set (including cookies and device headers), forwarding context and Emby prefix.
    const key = createHash("sha256")
      .update(
        JSON.stringify([
          context.upstream,
          /^\/emby(?=\/|\?|$)/i.test(request.url ?? ""),
          target.href,
          request.headers,
          request.socket.remoteAddress,
          timeout,
        ]),
      )
      .digest("hex");
    let entry = pending.get(key);
    // A late request must not inherit a nearly exhausted 3 s validation deadline.
    if (entry && performance.now() - entry.started > 250) return upstreamJson(context, target, timeout);
    if (entry) onJoin();
    else {
      if (pending.size >= 512) return upstreamJson(context, target, timeout);
      const controller = new AbortController();
      const task = upstreamJson({ ...context, signal: controller.signal }, target, timeout).finally(() => {
        if (pending.get(key)?.controller === controller) pending.delete(key);
      });
      entry = { controller, task, readers: 0, started: performance.now() };
      pending.set(key, entry);
    }
    const shared = entry;
    shared.readers++;
    return new Promise<UpstreamJson>((resolve, reject) => {
      function cancel() {
        if (--shared.readers === 0) {
          if (pending.get(key) === shared) pending.delete(key);
          shared.controller.abort();
        }
        reject(signal.reason);
      }
      signal.addEventListener("abort", cancel, { once: true });
      shared.task.then(resolve, reject).finally(() => signal.removeEventListener("abort", cancel));
    });
  }

  return async (
    context: ProxyTarget,
    url: URL,
    provenId: string | undefined,
    report: (reason: string, status?: number) => void,
    onJoin: () => void,
  ) => {
    let configuration: unknown;
    const id = await validatePrivateUser(
      url,
      async (target, timeout) => {
        const reply = await read(context, target, timeout, onJoin);
        configuration = (reply.body as { Configuration?: unknown } | null)?.Configuration;
        return reply;
      },
      provenId,
      report,
    );

    // Only expose preferences from a successful validation to this request's internal profile reads.
    function withPreferences(query: QueryUpstream, onReuse: () => void): QueryUpstream {
      if (!id || !configuration || typeof configuration !== "object") return query;
      return (target, timeout) => {
        const user = /^\/Users\/([^/]+)$/i.exec(target.pathname)?.[1];
        if (user && privateIdentity(decodeURIComponent(user)) === privateIdentity(id)) {
          onReuse();
          return Promise.resolve({ status: 200, headers: {}, body: { Configuration: configuration } });
        }
        return query(target, timeout);
      };
    }
    return { id, withPreferences };
  };
}
