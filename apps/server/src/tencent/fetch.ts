const HOSTS = new Set(["pbaccess.video.qq.com"]);
export type TencentFetch = typeof globalThis.fetch;

export function createTencentFetch(fetcher: TencentFetch = globalThis.fetch, timeoutMs = 12_000) {
  return async (url: string, body?: unknown, signal?: AbortSignal): Promise<unknown> => {
    const target = new URL(url);
    if (
      target.protocol !== "https:" ||
      !HOSTS.has(target.hostname) ||
      target.port ||
      target.username ||
      target.password
    )
      throw new Error("腾讯数据源地址不受信任");
    const timed = AbortSignal.timeout(timeoutMs);
    const combined = signal ? AbortSignal.any([timed, signal]) : timed;
    const response = await fetcher(target.href, {
      method: body === undefined ? "GET" : "POST",
      redirect: "error",
      signal: combined,
      headers: { Accept: "application/json", "Content-Type": "application/json", Referer: "https://v.qq.com/" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`腾讯数据源 HTTP ${response.status}`);
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error("腾讯数据源响应为空");
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      while (true) {
        combined.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 4 * 1024 * 1024) throw new Error("腾讯数据源响应过大");
        chunks.push(value);
      }
    } finally {
      await reader.cancel();
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new Error("腾讯数据源未返回有效 JSON");
    }
  };
}
