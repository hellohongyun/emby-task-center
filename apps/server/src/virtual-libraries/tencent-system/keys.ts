import {
  tencentSystemLibraryDefinitions,
  type TencentSystemLibraryKey,
} from "@emby-task-center/contracts/tencent-system-library";
import { tencentSystemDefinitionById, tencentSystemLibraryIds } from "./definitions";

/**
 * 系统库身份只来自稳定业务键或已持久化 ID；名称不参与身份判断。
 */
export function tencentSystemLibraryKey(library: { id: string; sourceKey?: string | null }): TencentSystemLibraryKey {
  const bySourceKey = tencentSystemLibraryDefinitions.find((entry) => entry.key === library.sourceKey)?.key;
  if (bySourceKey) return bySourceKey;
  const byId = tencentSystemDefinitionById(library.id)?.key;
  if (byId) return byId;
  const byKnownId = [...tencentSystemLibraryIds].find(([, id]) => id === library.id)?.[0];
  if (byKnownId) return byKnownId;
  throw new Error("tencent_system_library_identity_missing");
}
