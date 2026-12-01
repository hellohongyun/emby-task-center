import { eq } from "drizzle-orm";
import type { AppDatabase } from "@emby-task-center/database/client";
import { submissionUsers } from "@emby-task-center/database/schema";
import type { EmbyClient, EmbyUser } from "../integrations/emby-client";
import { workflowLog, type WorkflowLogger } from "../logging/workflow-log";
import { createVirtualLibraryMarketService } from "../virtual-libraries/market-service";
import {
  conflictingEmbyIds,
  readAccountMode,
  writeAccountMode,
  modePreviewToken,
  type AccountRecord,
} from "./account-mode";
import { audit } from "./domain-utils";
import { embySyncWarning, readEmbyUserDirectory, type EmbyUserDirectory } from "./emby-user-directory";
import { activeEmbySyncs, emptyEmbySyncReport, isConfiguredEmbySync } from "./emby-user-sync-state";
import { syncMemberQqAvatar } from "./member-qq-avatar";
import { qqNumberFromEmail } from "./member-profile";
import { pendingQqAvatarSyncIds } from "./qq-avatar-retry";

type ImportCandidate = {
  email: string;
  qqNumber: string;
  name: string;
  embyUserId: string;
  memberId: number | null;
  isAdministrator: boolean;
};

function qqFromEmbyName(name: string): string | null {
  return qqNumberFromEmail(name.includes("@") ? name.toLowerCase() : `${name}@qq.com`);
}

function accountUnavailable(user: EmbyUser | undefined): boolean {
  return !user?.Policy || !!user.Policy.IsDisabled;
}

function needsBindingReview(member: AccountRecord, user: EmbyUser | undefined): boolean {
  const qq = qqFromEmbyName(member.embyUsername?.trim() ?? "") ?? qqNumberFromEmail(member.email);
  return !qq || typeof user?.Name !== "string" || qqFromEmbyName(user.Name.trim()) !== qq;
}

export function planEmbyUserImport(database: AppDatabase, directory: EmbyUserDirectory) {
  const state = readAccountMode(database);
  const warning = embySyncWarning(state, directory);
  const { serverId, users } = directory;
  const members = database.select().from(submissionUsers).all();
  const conflictingIds = conflictingEmbyIds(members);
  const byEmbyId = new Map(members.map((member) => [member.embyUserId, member]));
  const byEmail = new Map(members.map((member) => [member.email.toLowerCase(), member]));
  const upstream = new Map(users.map((user) => [user.Id, user]));
  const reviewIds = new Set(state.embySyncReviewIds);
  const verifyOldBindings = warning === "emby_server_changed" || (state.embySyncReady && !state.embySyncServerId);
  const nextReviewIds = new Set(
    members
      .filter((member) => member.embyUserId && (verifyOldBindings || reviewIds.has(member.id)))
      .filter((member) => needsBindingReview(member, upstream.get(member.embyUserId!)))
      .map((member) => member.id),
  );
  const eligible: ImportCandidate[] = [];
  const excluded: Array<{ name: string; reason: string }> = [];
  const qqCounts = new Map<string, number>();
  for (const user of upstream.values()) {
    const qq = qqFromEmbyName(user.Name?.trim() ?? "");
    if (qq && !accountUnavailable(user)) qqCounts.set(qq, (qqCounts.get(qq) ?? 0) + 1);
  }

  for (const user of [...upstream.values()].sort((a, b) => a.Id.localeCompare(b.Id))) {
    const name = user.Name?.trim() ?? "";
    const qqNumber = qqFromEmbyName(name);
    const existing = byEmbyId.get(user.Id);
    const email = existing?.email ?? (qqNumber ? `${qqNumber}@qq.com` : "");
    const matched = existing ?? byEmail.get(email);
    const reason = user.Policy?.IsDisabled
      ? "disabled"
      : !user.Policy
        ? "policy_unavailable"
        : !qqNumber
          ? "not_qq"
          : conflictingIds.has(user.Id) ||
              (existing && nextReviewIds.has(existing.id)) ||
              (qqCounts.get(qqNumber) ?? 0) > 1 ||
              (matched?.embyUserId && matched.embyUserId !== user.Id)
            ? "conflict"
            : existing?.qqNumber
              ? "already_linked"
              : null;
    if (reason || !qqNumber) excluded.push({ name: name || user.Id, reason: reason ?? "not_qq" });
    else
      eligible.push({
        email,
        qqNumber,
        name,
        embyUserId: user.Id,
        memberId: matched?.id ?? null,
        isAdministrator: !!user.Policy?.IsAdministrator,
      });
  }

  const unavailableEmbyIds = [
    ...new Set(
      members.flatMap((member) =>
        member.embyUserId &&
        (nextReviewIds.has(member.id) ||
          conflictingIds.has(member.embyUserId) ||
          accountUnavailable(upstream.get(member.embyUserId)))
          ? [member.embyUserId]
          : [],
      ),
    ),
  ].sort();
  const embySyncReviewIds = [...nextReviewIds].sort((a, b) => a - b);
  const previewToken = modePreviewToken({
    revision: state.revision,
    serverId,
    warning,
    eligible,
    excluded,
    unavailableEmbyIds,
    embySyncReviewIds,
  });
  return { eligible, excluded, unavailableEmbyIds, previewToken, warning, embySyncReviewIds };
}

export async function syncUserModeAccounts(
  database: AppDatabase,
  emby: EmbyClient | undefined,
  options: { automatic?: boolean; previewToken?: string; logger?: WorkflowLogger; running?: () => boolean } = {},
) {
  const state = readAccountMode(database);
  const result = {
    linked: [] as Array<{ email: string; embyUserId: string; expiresAt: null }>,
    adopted: [] as Array<{ email: string; embyUserId: string }>,
    skipped: [] as Array<{ name: string; reason: string }>,
  };
  if (state.mode !== "user" || options.running?.() === false) return result;
  const confirmed = state.embySyncReady && state.embySyncServerId;
  if (options.automatic && (!confirmed || !isConfiguredEmbySync(emby))) return result;
  if (!confirmed && !options.previewToken) throw new Error("emby_preview_required");
  if (activeEmbySyncs.has(database)) {
    if (options.automatic) return result;
    throw new Error("emby_import_in_progress");
  }
  const actor = options.automatic ? "system" : "admin";
  const lastAttemptAt = new Date().toISOString();
  activeEmbySyncs.add(database);

  let directory: EmbyUserDirectory;
  let revision: number;
  try {
    directory = await readEmbyUserDirectory(emby);
    if (options.running?.() === false) return result;
    revision = database.transaction(
      (tx) => {
        const current = readAccountMode(tx);
        if (current.mode !== "user" || current.revision !== state.revision) throw new Error("access_preview_changed");
        const plan = planEmbyUserImport(tx, directory);
        if (plan.warning && (plan.warning !== "emby_server_changed" || !options.previewToken))
          throw new Error(plan.warning);
        if (options.previewToken && plan.previewToken !== options.previewToken)
          throw new Error("access_preview_changed");
        if (!directory.isCurrent()) throw new Error("emby_server_unverified");
        result.skipped = plan.excluded;
        const now = new Date().toISOString();
        const unlimitedIds = [...current.unlimitedIds];
        const userModeProfileOnlyIds = [...current.userModeProfileOnlyIds];
        const unavailableEmbyIds = new Set(plan.unavailableEmbyIds);
        for (const candidate of plan.eligible) {
          const { embyUserId, email, name, qqNumber, memberId, isAdministrator } = candidate;
          const existing =
            memberId === null ? null : tx.select().from(submissionUsers).where(eq(submissionUsers.id, memberId)).get();
          const profile = { embyUserId, embyUsername: name, qqNumber: existing?.qqNumber ?? qqNumber, updatedAt: now };
          const user = existing
            ? tx.update(submissionUsers).set(profile).where(eq(submissionUsers.id, existing.id)).returning().get()
            : tx
                .insert(submissionUsers)
                .values({
                  ...profile,
                  email,
                  enabled: !isAdministrator,
                  subscriptionExpiresAt: null,
                  embyMaxStreams: null,
                  createdAt: now,
                  joinSource: "Emby 同步",
                })
                .returning()
                .get();
          unavailableEmbyIds.delete(embyUserId);
          if (existing) result.adopted.push({ email, embyUserId });
          else {
            result.linked.push({ email, embyUserId, expiresAt: null });
            unlimitedIds.push(user.id);
            if (isAdministrator) userModeProfileOnlyIds.push(user.id);
            createVirtualLibraryMarketService(tx).initializeMember(user.id);
          }
          audit(tx, actor, "user.emby_imported", "submission_user", user.id, undefined, {
            embyUserId,
            adopted: !!existing,
          });
        }
        const nextRevision = current.revision + Number(current.embySyncServerId !== directory.serverId);
        if (!current.embySyncReady || nextRevision !== current.revision)
          audit(tx, actor, "access.emby_sync_confirmed", "settings", undefined, undefined, {
            replaced: current.embySyncServerId !== null && nextRevision !== current.revision,
            review: plan.embySyncReviewIds.length,
          });
        writeAccountMode(
          tx,
          {
            ...current,
            revision: nextRevision,
            embySyncReady: true,
            embySyncServerId: directory.serverId,
            embySyncReviewIds: plan.embySyncReviewIds,
            unlimitedIds,
            unavailableEmbyIds: [...unavailableEmbyIds].sort(),
            userModeProfileOnlyIds,
            embySyncReport: {
              lastAttemptAt,
              lastSuccessAt: new Date().toISOString(),
              linked: result.linked.length,
              adopted: result.adopted.length,
              skipped: result.skipped.length,
              unavailable: unavailableEmbyIds.size,
              error: null,
            },
          },
          actor,
        );
        return nextRevision;
      },
      { behavior: "immediate" },
    );
  } catch (error) {
    if (options.running?.() === false) return result;
    const current = readAccountMode(database);
    const code = error instanceof Error ? error.message : "";
    if (current.mode === "user" && current.revision === state.revision && code !== "access_preview_changed") {
      const reason = [
        "emby_import_unavailable",
        "emby_server_unverified",
        "emby_server_changed",
        "emby_directory_empty",
      ].includes(code)
        ? code
        : "emby_import_failed";
      writeAccountMode(
        database,
        {
          ...current,
          embySyncReport: { ...emptyEmbySyncReport, ...current.embySyncReport, lastAttemptAt, error: reason },
        },
        actor,
      );
      if (current.embySyncReport?.error !== reason)
        workflowLog(options.logger, "emby-user-sync").write(
          "warn",
          "emby_user_sync_failed",
          "Emby 用户同步暂停本轮更新",
          { reason },
        );
    }
    throw error;
  } finally {
    activeEmbySyncs.delete(database);
  }

  const canRun = () => {
    if (options.running?.() === false) return false;
    const current = readAccountMode(database);
    return current.mode === "user" && current.revision === revision && directory.isCurrent();
  };
  for (const id of pendingQqAvatarSyncIds(database)) {
    void syncMemberQqAvatar(database, emby, id, { logger: options.logger, missingOnly: true, canRun }).catch(
      () => undefined,
    );
  }
  return result;
}
