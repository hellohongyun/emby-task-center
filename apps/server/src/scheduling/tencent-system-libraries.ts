export interface TencentSystemLibraryRuntimeService {
  sync(): Promise<unknown>;
}

/**
 * 成员快照重建器：服务内部按输入签名与单飞合并重复触发，
 * 每分钟检查一次是否会因腾讯榜单/详情、库存扫描或采集设置变化而需要重建。
 */
export function startTencentSystemLibraryRuntime(
  service: TencentSystemLibraryRuntimeService,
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
    },
  };
}
