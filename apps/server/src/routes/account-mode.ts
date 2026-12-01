import type { Express, RequestHandler } from "express";
import { z } from "zod";
import type { AppDatabase } from "@emby-task-center/database/client";
import { concurrencyEscalationState, submissionUsers } from "@emby-task-center/database/schema";
import type { EmbyClient, EmbyUser } from "../integrations/emby-client";
import {
  accountModeSchema,
  conflictingEmbyIds,
  importedWithoutStreamLimit,
  modePreviewToken,
  readAccountMode,
  userMode,
  writeAccountMode,
  type AccountMode,
} from "../subscriptions/account-mode";
import { audit } from "../subscriptions/domain-utils";
import { planEmbyUserImport } from "../subscriptions/emby-user-import";
import { embySyncWarning, readEmbyUserDirectory } from "../subscriptions/emby-user-directory";
import { getEmbySyncStatus, isConfiguredEmbySync } from "../subscriptions/emby-user-sync-state";
import { syncAllStreamLimits } from "../subscriptions/emby-account";
import { memberStatus } from "../subscriptions/membership";
import {
  clearOwnedStreamLimit,
  nativeStreamLimit,
  ownedStreamLimit,
  streamPolicyKey,
} from "../subscriptions/stream-policy-ownership";

const switchSchema = z.strictObject({
  mode: accountModeSchema,
  previewToken: z.string().length(64),
  clearEmbyLimits: z.boolean().optional(),
});
const publicMemberOnly =
  /^\/api\/public\/subscriptions\/(?:card\/check|register\/verify|activate|member\/(?:unfreeze(?:\/ack)?|emby\/password))\/?$/;
const adminMemberOnly =
  /^\/api\/(?:cards(?:\/|$)|membership-drive-expiry(?:\/|$)|member-(?:expiry|inactivity)-cleanup(?:\/|$)|concurrency-policy(?:\/|$)|submission-users\/[^/]+\/(?:renew|reduce-days|restore|remind)\/?$)/;

export function guardMemberMode(database: AppDatabase, scope: "public" | "admin"): RequestHandler {
  const routes = scope === "public" ? publicMemberOnly : adminMemberOnly;
  return (request, response, next) => {
    const path = request.path.toLowerCase();
    const embyAccountWrite =
      scope === "admin" && !["GET", "HEAD"].includes(request.method) && /^\/api\/emby\/users(?:\/|$)/.test(path);
    if ((routes.test(path) || embyAccountWrite) && userMode(database))
      return void response.status(409).json({ error: "member_mode_required" });
    next();
  };
}

function modePlan(database: AppDatabase, targetMode: AccountMode, users: EmbyUser[] | undefined) {
  const state = readAccountMode(database);
  const members = database.select().from(submissionUsers).orderBy(submissionUsers.id).all();
  const conflictingIds = conflictingEmbyIds(members);
  const frozenIds = new Set(
    database
      .select()
      .from(concurrencyEscalationState)
      .all()
      .filter((entry) => entry.disabledUntil)
      .map((entry) => entry.memberId),
  );
  const upstream = new Map(users?.map((user) => [user.Id, user]));
  const eligible: Array<{ email: string; embyUserId: string | null }> = [];
  const excluded: Array<{ email: string; reason: string }> = [];
  const affected: Array<{ email: string; reason: string; streamLimit?: number }> = [];
  const clearable: Array<{ id: string; email: string; limit: number }> = [];
  const withheldIds: number[] = [];
  const unavailableEmbyIds: string[] = [];
  const now = new Date();
  for (const member of members) {
    const { id, email, embyUserId } = member;
    const policy = embyUserId ? upstream.get(embyUserId)?.Policy : undefined;
    const conflicting = embyUserId && conflictingIds.has(embyUserId);
    const unavailable =
      embyUserId &&
      (conflicting || (users ? !policy || policy.IsDisabled : state.unavailableEmbyIds.includes(embyUserId)));
    if (unavailable) unavailableEmbyIds.push(embyUserId);

    const expiry = memberStatus(member, now);
    const reason =
      (!member.enabled && !(targetMode === "user" && state.userModeProfileOnlyIds.includes(id))) ||
      (targetMode === "user" && state.portalBlockedIds.includes(id))
        ? "member_disabled"
        : expiry === "expired"
          ? "membership_expired"
          : frozenIds.has(id)
            ? "member_frozen"
            : targetMode === "user" && unavailable
              ? conflicting
                ? "conflict"
                : "emby_unavailable"
              : null;
    if (reason) excluded.push({ email, reason });
    else eligible.push({ email, embyUserId });
    if (reason) withheldIds.push(id);

    const limit = policy ? nativeStreamLimit(policy) : 0;
    if (targetMode === "user" && embyUserId && limit > 0) {
      const isOwned =
        !conflicting &&
        !policy?.IsAdministrator &&
        ownedStreamLimit(database, streamPolicyKey(database, embyUserId)) === limit;
      affected.push({ email, reason: isOwned ? "owned_stream_limit" : "upstream_limit_unchanged", streamLimit: limit });
      if (isOwned) clearable.push({ id: embyUserId, email, limit });
    }
    if (
      targetMode === "member" &&
      (member.subscriptionExpiresAt ||
        member.embyMaxStreams ||
        frozenIds.has(id) ||
        (embyUserId && !importedWithoutStreamLimit(state, member)))
    )
      affected.push({ email, reason: "membership_rules_restore" });
  }
  const result = { mode: state.mode, targetMode, eligible, excluded, affected };
  const previewToken = modePreviewToken({ revision: state.revision, result, withheldIds, unavailableEmbyIds });
  return { state, result: { ...result, previewToken }, withheldIds, unavailableEmbyIds, clearable };
}

async function currentEmbyUsers(database: AppDatabase, emby: EmbyClient | undefined): Promise<EmbyUser[] | undefined> {
  if (!isConfiguredEmbySync(emby)) return undefined;
  const directory = await readEmbyUserDirectory(emby);
  if (embySyncWarning(readAccountMode(database), directory)) return undefined;
  return directory.users;
}

export function sendAccountModeError(error: unknown, response: import("express").Response): void {
  const code = error instanceof Error ? error.message : "";
  if (
    [
      "access_preview_changed",
      "emby_preview_required",
      "emby_import_unavailable",
      "user_mode_required",
      "emby_import_in_progress",
      "emby_server_changed",
      "emby_server_unverified",
      "emby_directory_empty",
    ].includes(code)
  )
    response.status(409).json({ error: code });
  else if (code === "emby_import_failed") response.status(502).json({ error: code });
  else throw error;
}

export function registerPublicAccountMode(app: Express, database: AppDatabase): void {
  app.get("/api/public/access-mode", (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.json({ mode: readAccountMode(database).mode });
  });
}

export function registerAdminAccountMode(app: Express, database: AppDatabase, emby: EmbyClient | undefined): void {
  const path = "/api/access-mode";
  app.get(path, (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    const { mode, embySyncReady } = readAccountMode(database);
    response.json({
      mode,
      embySyncReady,
      ...(mode === "user" ? { embySync: getEmbySyncStatus(database, emby) } : {}),
    });
  });

  app.get(`${path}/preview`, async (request, response) => {
    const target = accountModeSchema.safeParse(request.query.mode);
    if (!target.success) return void response.status(400).json({ error: "invalid_request" });
    try {
      const users = target.data === "user" ? await currentEmbyUsers(database, emby) : undefined;
      response.json(modePlan(database, target.data, users).result);
    } catch (error) {
      sendAccountModeError(error, response);
    }
  });

  app.put(path, async (request, response) => {
    const command = switchSchema.safeParse(request.body);
    if (!command.success) return void response.status(400).json({ error: "invalid_request" });
    try {
      const { mode, previewToken, clearEmbyLimits } = command.data;
      const users = mode === "user" ? await currentEmbyUsers(database, emby) : undefined;
      const plan = database.transaction(
        (tx) => {
          const plan = modePlan(tx, mode, users);
          if (plan.result.previewToken !== previewToken) throw new Error("access_preview_changed");
          if (mode === plan.state.mode) return plan;
          const isUserMode = mode === "user";
          writeAccountMode(
            tx,
            {
              ...plan.state,
              mode,
              revision: plan.state.revision + 1,
              embySyncReady: false,
              embySyncReport: null,
              withheldIds: isUserMode ? plan.withheldIds : plan.state.withheldIds,
              unavailableEmbyIds: isUserMode ? plan.unavailableEmbyIds : plan.state.unavailableEmbyIds,
            },
            "admin",
          );
          audit(tx, "admin", "access.mode_changed", "settings", undefined, undefined, {
            from: plan.state.mode,
            to: mode,
            eligible: plan.result.eligible.length,
          });
          return plan;
        },
        { behavior: "immediate" },
      );
      const current = readAccountMode(database);
      const limitResults = [];
      if (mode === "user" && clearEmbyLimits) {
        for (const account of plan.clearable) {
          const result = await clearOwnedStreamLimit(database, emby, account.id, account.limit, current.revision);
          limitResults.push({ email: account.email, result });
          audit(database, "admin", "access.stream_limit_clear_attempt", "settings", undefined, undefined, {
            embyUserId: account.id,
            result,
          });
        }
      }
      const { mode: activeMode, embySyncReady } = readAccountMode(database);
      if (activeMode === "member" && plan.state.mode === "user")
        void syncAllStreamLimits(database, emby).catch(() => undefined);
      response.json({
        mode: activeMode,
        embySyncReady,
        limitResults,
        ...(activeMode === "user" ? { embySync: getEmbySyncStatus(database, emby) } : {}),
      });
    } catch (error) {
      sendAccountModeError(error, response);
    }
  });

  app.get(`${path}/emby-preview`, async (_request, response) => {
    try {
      response.setHeader("Cache-Control", "no-store");
      if (!userMode(database)) throw new Error("user_mode_required");
      const directory = await readEmbyUserDirectory(emby);
      if (!userMode(database)) throw new Error("user_mode_required");
      const { eligible, excluded, previewToken, warning, unavailableEmbyIds } = planEmbyUserImport(database, directory);
      response.json({ eligible, excluded, previewToken, warning, unavailableCount: unavailableEmbyIds.length });
    } catch (error) {
      sendAccountModeError(error, response);
    }
  });
}
