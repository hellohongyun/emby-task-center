import { and, eq } from "drizzle-orm";
import type { z } from "zod";
import type { AppDatabase } from "@emby-task-center/database/client";
import { submissionUsers } from "@emby-task-center/database/schema";
import type { EmbyClient } from "../integrations/emby-client";
import { workflowLog, type WorkflowLog, type WorkflowLogger } from "../logging/workflow-log";
import { accountProfileAccessible } from "./account-mode";
import { type memberProfileSchema, toMemberProfile } from "./member-profile";
import { getSubmissionUser } from "./membership";
import { fetchQqAvatar } from "./qq-avatar-image";
import {
  clearQqAvatarRetry,
  hasManagedQqAvatar,
  qqAvatarRetryDeferred,
  recordUnavailableQqAvatar,
} from "./qq-avatar-retry";

export { fetchQqAvatar } from "./qq-avatar-image";

type SyncStatus = NonNullable<typeof submissionUsers.$inferSelect.qqAvatarSyncStatus>;
export type AvatarRefreshOutcome = "updated" | "unchanged" | "preserved" | "unavailable" | "failed" | "skipped";
interface AvatarRefreshOptions {
  replace?: boolean;
  managedOnly?: boolean;
  missingOnly?: boolean;
  canRun?: () => boolean;
  logger?: WorkflowLogger | undefined;
  log?: WorkflowLog;
  signal?: AbortSignal;
}
const queues = new WeakMap<AppDatabase, Map<number, Promise<unknown>>>();

async function inMemberOrder<T>(database: AppDatabase, id: number, action: () => Promise<T>): Promise<T> {
  let queue = queues.get(database);
  if (!queue) {
    queue = new Map();
    queues.set(database, queue);
  }
  const previous = queue.get(id) ?? Promise.resolve();
  const current = previous.then(action, action);
  queue.set(id, current);
  try {
    return await current;
  } finally {
    if (queue.get(id) === current) queue.delete(id);
  }
}

async function syncAvatar(
  database: AppDatabase,
  emby: EmbyClient | undefined,
  id: number,
  options: AvatarRefreshOptions,
): Promise<AvatarRefreshOutcome> {
  const { replace, managedOnly, missingOnly, canRun, signal } = options;
  if (signal?.aborted || canRun?.() === false) return "skipped";
  const member = getSubmissionUser(database, id);
  if (!member?.qqNumber || !member.embyUserId || !emby) return "skipped";
  const { qqNumber, embyUserId } = member;
  if (
    (managedOnly || missingOnly) &&
    (!accountProfileAccessible(database, member) || qqAvatarRetryDeferred(database, member))
  )
    return "skipped";
  if (managedOnly && !hasManagedQqAvatar(member)) return "skipped";
  const log = options.log ?? workflowLog(options.logger, "qq-avatar");
  const started = Date.now();
  const context = { memberId: id };
  let stage = "检查 Emby 头像";
  let writing = false;

  const storeStatus = (status: SyncStatus, tag?: string) => {
    if (!writing && (signal?.aborted || canRun?.() === false)) return false;
    return database.transaction((tx) => {
      const changed = tx
        .update(submissionUsers)
        .set({
          qqAvatarSyncStatus: status,
          ...(tag ? { qqAvatarSyncedTag: tag, qqAvatarSyncedEmbyUserId: embyUserId } : {}),
        })
        .where(
          and(
            eq(submissionUsers.id, id),
            eq(submissionUsers.qqNumber, qqNumber),
            eq(submissionUsers.embyUserId, embyUserId),
          ),
        )
        .run();
      if (!changed.changes) return false;
      if (status === "unavailable") recordUnavailableQqAvatar(tx, member);
      else if (member.qqAvatarSyncStatus === "unavailable") clearQqAvatarRetry(tx, id);
      return true;
    });
  };

  try {
    if (!emby.configured) return "skipped";
    const session = emby.openUserAvatarSession?.();
    if (!session) return "skipped";
    if (!managedOnly) log.write("info", "avatar_check_started", `会员 #${id} 开始检查 Emby 头像`, context);
    const currentTag = await session.readTag(embyUserId, signal);
    const managed = currentTag === member.qqAvatarSyncedTag && member.qqAvatarSyncedEmbyUserId === embyUserId;
    function preserveAvatar() {
      if (!storeStatus("preserved")) return "skipped" as const;
      if (!managedOnly || member?.qqAvatarSyncStatus !== "preserved")
        log.write("info", "avatar_preserved", `会员 #${id} 保留 Emby 自定义头像`, context, Date.now() - started);
      return "preserved" as const;
    }
    if (currentTag) {
      if (!managed && (!replace || missingOnly)) return preserveAvatar();
      if (missingOnly) {
        return storeStatus("synced", currentTag) ? "unchanged" : "skipped";
      }
    }
    if (managedOnly && !managed) {
      storeStatus("pending");
      return "skipped";
    }

    stage = "获取 QQ 头像";
    if (!managedOnly) log.write("info", "avatar_qq_fetch_started", `会员 #${id} 正在获取 QQ 头像`, context);
    const image = await fetchQqAvatar(qqNumber, signal);
    if (!image) {
      if (!storeStatus("unavailable")) return "skipped";
      log.write(
        "warn",
        "avatar_unavailable",
        `会员 #${id} 的 QQ 头像返回默认图，已跳过`,
        context,
        Date.now() - started,
      );
      return "unavailable";
    }
    stage = "比较头像内容";
    if (currentTag && managed && (await session.readImage(embyUserId, currentTag, signal)).equals(image.body)) {
      if (!storeStatus("synced", currentTag)) return "skipped";
      if (!managedOnly)
        log.write("info", "avatar_unchanged", `会员 #${id} 的头像无变化`, context, Date.now() - started);
      return "unchanged";
    }

    stage = "复核 Emby 头像";
    if (!replace || missingOnly) {
      const confirmedTag = await session.readTag(embyUserId, signal);
      if (confirmedTag !== currentTag) {
        if (confirmedTag) return preserveAvatar();
        return "skipped";
      }
    }

    const fresh = getSubmissionUser(database, id);
    if (
      fresh?.qqNumber !== qqNumber ||
      fresh.embyUserId !== embyUserId ||
      ((managedOnly || missingOnly) && !accountProfileAccessible(database, fresh)) ||
      canRun?.() === false
    )
      return "skipped";
    signal?.throwIfAborted();
    stage = "上传至 Emby";
    log.write("info", "avatar_upload_started", `会员 #${id} 的 QQ 头像正在上传到 Emby`, context);
    // Once a write starts, finish its bounded readback before graceful shutdown.
    writing = true;
    await session.upload(embyUserId, image);
    stage = "回读 Emby 头像";
    const tag = await session.readTag(embyUserId);
    if (!tag || !(await session.readImage(embyUserId, tag)).equals(image.body)) throw new Error("avatar_unverified");
    storeStatus("synced", tag);
    log.write("info", "avatar_updated", `会员 #${id} 的 Emby 头像已更新`, context, Date.now() - started);
    return "updated";
  } catch (error) {
    if (!storeStatus("failed")) return "skipped";
    const message = error instanceof Error ? error.message : "";
    const reason =
      /^(?:(?:image|emby)_http_\d{3}|image_timeout|qq_avatar_invalid_format|avatar_unverified|emby_connection_changed)$/.test(
        message,
      )
        ? message
        : error instanceof Error && error.name === "TimeoutError"
          ? "timeout"
          : "request_failed";
    log.write("warn", "avatar_sync_failed", `会员 #${id} ${stage}失败`, { ...context, reason }, Date.now() - started);
    return "failed";
  }
}

export function syncMemberQqAvatar(
  database: AppDatabase,
  emby: EmbyClient | undefined,
  id: number,
  options: AvatarRefreshOptions = {},
): Promise<AvatarRefreshOutcome> {
  if (options.missingOnly && queues.get(database)?.has(id)) return Promise.resolve("skipped");
  return inMemberOrder(database, id, () => syncAvatar(database, emby, id, options));
}

export async function drainQqAvatarSync(database: AppDatabase): Promise<void> {
  await Promise.allSettled(queues.get(database)?.values() ?? []);
}

export function updateMemberProfile(
  database: AppDatabase,
  emby: EmbyClient | undefined,
  id: number,
  input: z.infer<typeof memberProfileSchema>,
  options: { admin?: boolean; logger?: WorkflowLogger | undefined } = {},
) {
  return inMemberOrder(database, id, async () => {
    const member = getSubmissionUser(database, id);
    if (!member || (!options.admin && !accountProfileAccessible(database, member))) return null;
    const changed = input.qqNumber !== member.qqNumber;
    const updated = database
      .update(submissionUsers)
      .set({
        qqNumber: input.qqNumber,
        joinSource: input.joinSource || null,
        ...(changed ? { qqAvatarSyncStatus: input.qqNumber ? "pending" : null } : {}),
        updatedAt: new Date().toISOString(),
      })
      .where(eq(submissionUsers.id, id))
      .returning()
      .get();
    if (!updated) return null;
    if (changed && member.qqAvatarSyncStatus === "unavailable") clearQqAvatarRetry(database, id);
    if (
      updated.qqNumber &&
      (changed || !updated.qqAvatarSyncStatus || ["pending", "failed"].includes(updated.qqAvatarSyncStatus))
    )
      await syncAvatar(database, emby, id, { logger: options.logger });
    const current = getSubmissionUser(database, id);
    return current && (options.admin || accountProfileAccessible(database, current)) ? toMemberProfile(current) : null;
  });
}
