import { and, eq, inArray, isNotNull, isNull, or } from "drizzle-orm";
import type { AppDatabase } from "@emby-task-center/database/client";
import { appSettings, submissionUsers } from "@emby-task-center/database/schema";
import { modePreviewToken } from "./account-mode";

const unavailableRetryMs = 24 * 60 * 60_000;

export const qqAvatarCandidateFields = {
  id: submissionUsers.id,
  qqNumber: submissionUsers.qqNumber,
  embyUserId: submissionUsers.embyUserId,
  createdAt: submissionUsers.createdAt,
  qqAvatarSyncStatus: submissionUsers.qqAvatarSyncStatus,
  qqAvatarSyncedTag: submissionUsers.qqAvatarSyncedTag,
  qqAvatarSyncedEmbyUserId: submissionUsers.qqAvatarSyncedEmbyUserId,
};

type AvatarCandidate = Pick<typeof submissionUsers.$inferSelect, keyof typeof qqAvatarCandidateFields>;

export function hasManagedQqAvatar(member: AvatarCandidate): boolean {
  return !!member.qqAvatarSyncedTag && member.qqAvatarSyncedEmbyUserId === member.embyUserId;
}

function retryKey(id: number): string {
  return `access.qqAvatarRetry.${id}`;
}

function avatarBinding(member: AvatarCandidate): string {
  return JSON.stringify(modePreviewToken([member.createdAt, member.qqNumber, member.embyUserId]));
}

export function qqAvatarRetryDeferred(database: AppDatabase, member: AvatarCandidate): boolean {
  if (member.qqAvatarSyncStatus !== "unavailable") return false;
  const row = database
    .select({ value: appSettings.value, checkedAt: appSettings.updatedAt })
    .from(appSettings)
    .where(eq(appSettings.key, retryKey(member.id)))
    .get();
  return !!row && row.value === avatarBinding(member) && Date.now() < Date.parse(row.checkedAt) + unavailableRetryMs;
}

export function recordUnavailableQqAvatar(database: AppDatabase, member: AvatarCandidate): void {
  const values = { value: avatarBinding(member), updatedAt: new Date().toISOString(), updatedBy: "system" };
  database
    .insert(appSettings)
    .values({ key: retryKey(member.id), ...values })
    .onConflictDoUpdate({ target: appSettings.key, set: values })
    .run();
}

export function clearQqAvatarRetry(database: AppDatabase, id: number): void {
  database
    .delete(appSettings)
    .where(eq(appSettings.key, retryKey(id)))
    .run();
}

export function pendingQqAvatarSyncIds(database: AppDatabase): number[] {
  const members = database
    .select(qqAvatarCandidateFields)
    .from(submissionUsers)
    .where(
      and(
        isNotNull(submissionUsers.embyUserId),
        isNotNull(submissionUsers.qqNumber),
        or(
          isNull(submissionUsers.qqAvatarSyncStatus),
          inArray(submissionUsers.qqAvatarSyncStatus, ["pending", "failed", "unavailable"]),
        ),
      ),
    )
    .all();
  return members
    .filter(
      (member) =>
        member.qqAvatarSyncStatus !== "unavailable" ||
        (!hasManagedQqAvatar(member) && !qqAvatarRetryDeferred(database, member)),
    )
    .map(({ id }) => id);
}
