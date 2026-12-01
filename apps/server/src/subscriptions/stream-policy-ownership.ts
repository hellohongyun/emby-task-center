import { eq } from "drizzle-orm";
import type { AppDatabase } from "@emby-task-center/database/client";
import { appSettings } from "@emby-task-center/database/schema";
import type { EmbyClient, EmbyUserPolicy } from "../integrations/emby-client";
import { createEmbyUserService } from "../integrations/emby-user-service";
import { readSetting } from "../settings/store";
import { modePreviewToken, readAccountMode } from "./account-mode";

export function streamPolicyKey(database: AppDatabase, userId: string): string {
  return `access.streamLimit.${modePreviewToken([readSetting(database, "emby.baseUrl"), userId])}`;
}

export function nativeStreamLimit(policy: EmbyUserPolicy): number {
  const value = policy.SimultaneousStreamLimit;
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : 0;
}

export function ownedStreamLimit(database: AppDatabase, key: string): number | null {
  const stored = database.select({ value: appSettings.value }).from(appSettings).where(eq(appSettings.key, key)).get();
  const limit = Number(stored?.value);
  return Number.isInteger(limit) && limit > 0 ? limit : null;
}

export function recordStreamLimit(database: AppDatabase, key: string, previous: number, applied: number): void {
  if (applied > 0 && (previous === 0 || previous === ownedStreamLimit(database, key))) {
    const values = { value: String(applied), updatedAt: new Date().toISOString(), updatedBy: "system" };
    database
      .insert(appSettings)
      .values({ key, ...values })
      .onConflictDoUpdate({ target: appSettings.key, set: values })
      .run();
  } else {
    database.delete(appSettings).where(eq(appSettings.key, key)).run();
  }
}

export async function clearOwnedStreamLimit(
  database: AppDatabase,
  emby: EmbyClient | undefined,
  userId: string,
  expected: number,
  revision: number,
): Promise<"cleared" | "unchanged" | "failed"> {
  const key = streamPolicyKey(database, userId);
  try {
    const previous = await createEmbyUserService(emby).applyPolicy(userId, { SimultaneousStreamLimit: 0 }, (policy) => {
      const state = readAccountMode(database);
      return (
        state.mode === "user" &&
        state.revision === revision &&
        key === streamPolicyKey(database, userId) &&
        ownedStreamLimit(database, key) === expected &&
        nativeStreamLimit(policy) === expected &&
        !policy.IsAdministrator
      );
    });
    if (!previous) return "unchanged";
    recordStreamLimit(database, key, expected, 0);
    return "cleared";
  } catch {
    return "failed";
  }
}
