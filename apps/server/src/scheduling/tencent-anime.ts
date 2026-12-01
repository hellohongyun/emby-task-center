export interface TencentAnimeRuntimeService {
  sync(options?: { force?: boolean }): Promise<void>;
  stop(): void;
}

/** The service owns persisted due times, enablement, retry backoff and single-flight. */
export function startTencentAnimeRuntime(
  service: TencentAnimeRuntimeService,
  onError: (error: unknown) => void = () => undefined,
  intervalMs = 60_000,
) {
  let stopped = false;
  const tick = () => {
    if (stopped) return;
    void service.sync().catch((error) => {
      if (!stopped) onError(error);
    });
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  tick();
  return {
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      service.stop();
    },
  };
}
