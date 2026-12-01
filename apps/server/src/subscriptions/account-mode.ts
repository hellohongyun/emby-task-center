import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "@emby-task-center/database/client";
import { appSettings, submissionUsers } from "@emby-task-center/database/schema";

export const accountModeSchema = z.enum(["member", "user"]);
export type AccountMode = z.infer<typeof accountModeSchema>;
export type AccountRecord = typeof submissionUsers.$inferSelect;

const stateKey = "access.accountModeState";
const syncReportSchema = z.object({
  lastAttemptAt: z.string().nullable(),
  lastSuccessAt: z.string().nullable(),
  linked: z.number().nonnegative(),
  adopted: z.number().nonnegative(),
  skipped: z.number().nonnegative(),
  unavailable: z.number().nonnegative(),
  error: z.string().nullable(),
});
const stateSchema = z.object({
  mode: accountModeSchema,
  revision: z.number().int().nonnegative(),
  embySyncReady: z.boolean(),
  embySyncServerId: z.string().nullable().default(null),
  embySyncReviewIds: z.array(z.number()).default([]),
  embySyncReport: syncReportSchema.nullable().default(null),
  withheldIds: z.array(z.number()),
  portalBlockedIds: z.array(z.number()).default([]),
  userModeProfileOnlyIds: z.array(z.number()).default([]),
  unavailableEmbyIds: z.array(z.string()),
  unlimitedIds: z.array(z.number()),
});
export type AccountModeState = z.infer<typeof stateSchema>;

export function readAccountMode(database: AppDatabase): AccountModeState {
  const row = database
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, stateKey))
    .get();
  if (row?.value) {
    const parsed = stateSchema.safeParse(JSON.parse(row.value) as unknown);
    if (parsed.success) return parsed.data;
    throw new Error("Invalid persisted account mode");
  }
  return {
    mode: "member",
    revision: 0,
    embySyncReady: false,
    embySyncServerId: null,
    embySyncReviewIds: [],
    embySyncReport: null,
    withheldIds: [],
    portalBlockedIds: [],
    userModeProfileOnlyIds: [],
    unavailableEmbyIds: [],
    unlimitedIds: [],
  };
}

export function writeAccountMode(database: AppDatabase, state: AccountModeState, actor: "admin" | "system"): void {
  const values = { value: JSON.stringify(state), updatedAt: new Date().toISOString(), updatedBy: actor };
  database
    .insert(appSettings)
    .values({ key: stateKey, ...values })
    .onConflictDoUpdate({ target: appSettings.key, set: values })
    .run();
}

export function userMode(database: AppDatabase): boolean {
  return readAccountMode(database).mode === "user";
}

export function modePreviewToken(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function importedWithoutStreamLimit(
  state: AccountModeState,
  member: Pick<AccountRecord, "id" | "embyMaxStreams">,
): boolean {
  return state.unlimitedIds.includes(member.id) && !(member.embyMaxStreams && member.embyMaxStreams > 0);
}

export function userPortalError(state: AccountModeState, member: AccountRecord): string | null {
  if (state.withheldIds.includes(member.id)) return "member_disabled";
  if (member.embyUserId && state.unavailableEmbyIds.includes(member.embyUserId)) return "member_disabled";
  return null;
}

export function accountProfileAccessible(database: AppDatabase, member: AccountRecord): boolean {
  const state = readAccountMode(database);
  return state.mode === "user" ? !userPortalError(state, member) : member.enabled;
}

export function conflictingEmbyIds(accounts: Array<Pick<AccountRecord, "embyUserId">>): Set<string> {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const { embyUserId } of accounts) {
    if (!embyUserId) continue;
    if (seen.has(embyUserId)) duplicates.add(embyUserId);
    seen.add(embyUserId);
  }
  return duplicates;
}
