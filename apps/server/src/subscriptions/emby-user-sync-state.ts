import type { AppDatabase } from "@emby-task-center/database/client";
import type { EmbyClient } from "../integrations/emby-client";
import { readSetting } from "../settings/store";
import { readAccountMode, type AccountModeState } from "./account-mode";

export const activeEmbySyncs = new WeakSet<AppDatabase>();
export const emptyEmbySyncReport = {
  lastAttemptAt: null,
  lastSuccessAt: null,
  linked: 0,
  adopted: 0,
  skipped: 0,
  unavailable: 0,
  error: null,
};

export function isConfiguredEmbySync(emby: EmbyClient | undefined): boolean {
  return !!(emby?.configured && emby.listUsers);
}

function syncStatus(database: AppDatabase, state: AccountModeState, emby: EmbyClient | undefined) {
  const report = state.embySyncReport;
  if (!isConfiguredEmbySync(emby)) return "not_configured";
  if (activeEmbySyncs.has(database)) return "running";
  if (
    report?.error === "emby_server_changed" ||
    report?.error === "emby_directory_empty" ||
    report?.error === "emby_server_unverified"
  )
    return "confirmation_required";
  if (!state.embySyncReady || !state.embySyncServerId) return "awaiting_confirmation";
  if (report?.error) return "failed";
  return report?.lastSuccessAt ? "success" : "idle";
}

export function getEmbySyncStatus(database: AppDatabase, emby: EmbyClient | undefined) {
  const state = readAccountMode(database);
  return {
    ...emptyEmbySyncReport,
    ...state.embySyncReport,
    status: syncStatus(database, state, emby),
    automaticEnabled: readSetting(database, "emby.enabled"),
    awaitingFirstConfirmation: !state.embySyncReady || !state.embySyncServerId,
  };
}
