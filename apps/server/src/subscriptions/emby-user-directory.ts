import type { EmbyClient, EmbyUser } from "../integrations/emby-client";
import type { AccountModeState } from "./account-mode";

export type EmbySyncWarning = "emby_server_changed" | "emby_directory_empty" | "emby_server_unverified";

async function readServerId(emby: EmbyClient): Promise<string | null> {
  try {
    return (await emby.systemInfo()).id?.trim() || null;
  } catch {
    return null;
  }
}

export async function readEmbyUserDirectory(emby: EmbyClient | undefined) {
  if (!emby?.configured || !emby.listUsers) throw new Error("emby_import_unavailable");
  const identity = emby.mediaStreamsCacheIdentity;
  const isCurrent = () => emby.configured && identity === emby.mediaStreamsCacheIdentity;
  const serverId = await readServerId(emby);
  if (!serverId || !isCurrent()) return { serverId: null, users: [], isCurrent };
  let users: EmbyUser[];
  try {
    users = await emby.listUsers();
    if (
      !Array.isArray(users) ||
      users.some((user) => typeof user?.Id !== "string" || !user.Id.trim() || typeof user.Name !== "string") ||
      new Set(users.map((user) => user.Id)).size !== users.length ||
      (users.length > 0 && !users.some(({ Policy }) => Policy && typeof Policy === "object" && !Array.isArray(Policy)))
    )
      throw new Error("invalid_directory");
  } catch {
    throw new Error("emby_import_failed");
  }
  // Both the saved credentials and the instance behind a stable URL can change during a request.
  if (!isCurrent() || (await readServerId(emby)) !== serverId || !isCurrent()) {
    return { serverId: null, users: [], isCurrent };
  }
  return { serverId, users, isCurrent };
}

export type EmbyUserDirectory = Awaited<ReturnType<typeof readEmbyUserDirectory>>;

export function embySyncWarning(state: AccountModeState, directory: EmbyUserDirectory): EmbySyncWarning | null {
  if (!directory.serverId || !directory.isCurrent()) return "emby_server_unverified";
  if (!directory.users.length) return "emby_directory_empty";
  if (state.embySyncServerId && state.embySyncServerId !== directory.serverId) return "emby_server_changed";
  return null;
}
