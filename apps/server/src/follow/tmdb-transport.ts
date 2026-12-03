import { createTmdbRequest, TmdbRequestTimeoutError } from "../tmdb/request";

const networkCodes = new Set([
  "EAI_AGAIN",
  "ENOTFOUND",
  "ECONNREFUSED",
  "ECONNRESET",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "EPIPE",
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
]);

function networkFailure(error: unknown): boolean {
  if (error instanceof TmdbRequestTimeoutError || (error instanceof DOMException && error.name === "TimeoutError"))
    return true;
  const cause = error instanceof Error ? (error.cause ?? error) : null;
  return cause instanceof Error && "code" in cause && typeof cause.code === "string" && networkCodes.has(cause.code);
}

export function createFollowTmdbRequest(options: { token: string; fetchImpl: typeof fetch; signal?: AbortSignal }) {
  const fetchImpl: typeof fetch = (input, init) =>
    options.fetchImpl(input, {
      ...init,
      signal:
        options.signal && init?.signal
          ? AbortSignal.any([options.signal, init.signal])
          : (options.signal ?? init?.signal),
      redirect: "error",
    });
  const connected = createTmdbRequest({ token: options.token, fetchImpl, apiBaseUrl: "https://api.tmdb.org/3" });
  const documented = createTmdbRequest({ token: options.token, fetchImpl });
  let preferred = connected;

  return async (path: string, query: URLSearchParams): Promise<unknown> => {
    options.signal?.throwIfAborted();
    const first = preferred;
    try {
      return await first(path, query);
    } catch (error) {
      options.signal?.throwIfAborted();
      if (!networkFailure(error)) throw error;
      // Both origins are fixed TMDB endpoints; disabling redirects keeps authentication on them.
      const fallback = first === connected ? documented : connected;
      const result = await fallback(path, query);
      preferred = fallback;
      return result;
    }
  };
}
