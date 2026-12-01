import { createHash } from "node:crypto";
import {
  tencentSystemLibraryBoards,
  tencentSystemLibraryDefinitions,
  type TencentSystemLibraryDefinition,
  type TencentSystemLibraryKey,
} from "@emby-task-center/contracts/tencent-system-library";

/**
 * 稳定业务键 → 稳定播放器/市场 ID。
 * 与 tgtodrive 的 `ttd-` 前缀保持同类兼容格式：非 32 位 hex 的命名空间 ID，避免与手选库 ID 冲突。
 */
export function tencentSystemLibraryId(key: TencentSystemLibraryKey): string {
  return `tencent-${createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
}

export const tencentSystemLibraryIds = new Map(
  tencentSystemLibraryDefinitions.map((definition) => [definition.key, tencentSystemLibraryId(definition.key)]),
);

export function tencentSystemDefinition(key: TencentSystemLibraryKey): TencentSystemLibraryDefinition | undefined {
  return tencentSystemLibraryDefinitions.find((definition) => definition.key === key);
}

export function tencentSystemDefinitionById(id: string): TencentSystemLibraryDefinition | undefined {
  return tencentSystemLibraryDefinitions.find((definition) => tencentSystemLibraryIds.get(definition.key) === id);
}

export function tencentSystemBoard(key: TencentSystemLibraryKey) {
  return tencentSystemLibraryBoards[key];
}

export function isTencentSystemLibraryKey(value: string): value is TencentSystemLibraryKey {
  return tencentSystemLibraryDefinitions.some((definition) => definition.key === value);
}
