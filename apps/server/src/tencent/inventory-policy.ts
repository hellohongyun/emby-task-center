export interface TencentInventoryPolicy {
  now: number;
  enabled?: boolean;
  maxAgeMs?: number;
}

export function inventoryFreshnessIssue(lastScannedAt: string | null, policy?: TencentInventoryPolicy): string | null {
  if (!policy) return null;
  if (policy.enabled === false) return "Emby 集成已关闭，暂不判断库存缺失";
  const scannedAt = lastScannedAt ? Date.parse(lastScannedAt) : NaN;
  if (!Number.isFinite(scannedAt) || !Number.isFinite(policy.now) || scannedAt > policy.now)
    return "Emby 库存扫描时间无效，请重新扫描媒体库";
  if (
    policy.maxAgeMs != null &&
    (!Number.isFinite(policy.maxAgeMs) || policy.maxAgeMs < 0 || policy.now - scannedAt > policy.maxAgeMs)
  )
    return "Emby 库存已过期，请刷新媒体库扫描后再判断缺失";
  return null;
}
