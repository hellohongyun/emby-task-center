import { afterEach, describe, expect, it, vi } from "vitest";
import { startTencentAnimeRuntime } from "./tencent-anime";

afterEach(() => vi.useRealTimers());

describe("Tencent anime runtime", () => {
  it("checks persisted due work at startup and every minute, and aborts on shutdown", async () => {
    vi.useFakeTimers();
    const service = { sync: vi.fn().mockResolvedValue(undefined), stop: vi.fn() };
    const runtime = startTencentAnimeRuntime(service);
    expect(service.sync).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(service.sync).toHaveBeenCalledTimes(2);
    expect(service.sync).toHaveBeenLastCalledWith();
    runtime.stop();
    runtime.stop();
    expect(service.stop).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(service.sync).toHaveBeenCalledTimes(2);
  });

  it("reports failed checks and continues scheduling", async () => {
    vi.useFakeTimers();
    const error = new Error("source failed");
    const service = { sync: vi.fn().mockRejectedValueOnce(error).mockResolvedValue(undefined), stop: vi.fn() };
    const onError = vi.fn();
    const runtime = startTencentAnimeRuntime(service, onError);
    await vi.advanceTimersByTimeAsync(0);
    expect(onError).toHaveBeenCalledWith(error);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(service.sync).toHaveBeenCalledTimes(2);
    runtime.stop();
  });

  it("does not emit a late failure after shutdown", async () => {
    vi.useFakeTimers();
    let reject!: (error: Error) => void;
    const service = {
      sync: () =>
        new Promise<void>((_resolve, fail) => {
          reject = fail;
        }),
      stop: vi.fn(),
    };
    const onError = vi.fn();
    const runtime = startTencentAnimeRuntime(service, onError);
    runtime.stop();
    reject(new Error("aborted"));
    await vi.advanceTimersByTimeAsync(0);
    expect(onError).not.toHaveBeenCalled();
  });
});
