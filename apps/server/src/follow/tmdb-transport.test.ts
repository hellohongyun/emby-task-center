import { afterEach, describe, expect, it, vi } from "vitest";
import { createFollowTmdbRequest } from "./tmdb-transport";

const language = new URLSearchParams({ language: "zh-CN" });
const reachable = "https://api.tmdb.org";
const documented = "https://api.themoviedb.org";
const requestedOrigins = (fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>) =>
  fetchImpl.mock.calls.map(([input]) => new URL(String(input)).origin);

afterEach(() => vi.useRealTimers());

describe("follow TMDB transport", () => {
  it("prefers the reachable HTTPS origin and never follows redirects", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ id: 42 }));
    const request = createFollowTmdbRequest({ token: "test-bearer", fetchImpl });

    await expect(request("/tv/42", language)).resolves.toEqual({ id: 42 });
    expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(
      `${reachable}/3/tv/42?language=zh-CN`,
      expect.objectContaining({
        redirect: "error",
        headers: expect.objectContaining({ authorization: "Bearer test-bearer" }),
      }),
    );
  });

  it("switches TMDB origins after a connection failure and retains the working origin", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(
        new TypeError("fetch failed", { cause: Object.assign(new Error("unreachable"), { code: "ENETUNREACH" }) }),
      )
      .mockResolvedValueOnce(Response.json({ id: 42 }))
      .mockResolvedValueOnce(Response.json({ season_number: 1 }));
    const token = "1".repeat(32);
    const request = createFollowTmdbRequest({ token, fetchImpl });

    await expect(request("/tv/42", language)).resolves.toEqual({ id: 42 });
    await expect(request("/tv/42/season/1", language)).resolves.toEqual({ season_number: 1 });
    expect(requestedOrigins(fetchImpl)).toEqual([reachable, documented, documented]);
    for (const [url, init] of fetchImpl.mock.calls) {
      expect(new URL(String(url)).searchParams.get("api_key")).toBe(token);
      expect(init?.redirect).toBe("error");
    }
  });

  it("falls back after a timed-out connection", async () => {
    vi.useFakeTimers();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementationOnce(() => new Promise(() => undefined))
      .mockResolvedValueOnce(Response.json({ id: 42 }));
    const request = createFollowTmdbRequest({ token: "test-bearer", fetchImpl });
    const result = expect(request("/tv/42", language)).resolves.toEqual({ id: 42 });

    await vi.advanceTimersByTimeAsync(15_000);
    await result;
    expect(requestedOrigins(fetchImpl)).toEqual([reachable, documented]);
    expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it.each([401, 404, 429])("does not retry HTTP %i on the alternate origin", async (status) => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(Response.json({}, { status }));
    const request = createFollowTmdbRequest({ token: "test-bearer", fetchImpl });
    await expect(request("/tv/42", language)).rejects.toThrow("request failed");
    expect(requestedOrigins(fetchImpl)).toEqual([reachable]);
  });

  it("does not retry invalid JSON or a blocked redirect", async () => {
    const rejectedRedirect = new TypeError("fetch failed", { cause: new Error("unexpected redirect") });
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("not JSON"))
      .mockRejectedValueOnce(rejectedRedirect);
    const request = createFollowTmdbRequest({ token: "test-bearer", fetchImpl });
    await expect(request("/tv/42", language)).rejects.toBeInstanceOf(SyntaxError);
    await expect(request("/tv/42", language)).rejects.toBe(rejectedRedirect);
    expect(requestedOrigins(fetchImpl)).toEqual([reachable, reachable]);
  });

  it("does not switch origins after cancellation", async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      controller.abort();
      throw Object.assign(new Error("unreachable"), { code: "ENETUNREACH" });
    });
    const request = createFollowTmdbRequest({ token: "test-bearer", fetchImpl, signal: controller.signal });
    await expect(request("/tv/42", language)).rejects.toMatchObject({ name: "AbortError" });
    expect(requestedOrigins(fetchImpl)).toEqual([reachable]);
  });
});
