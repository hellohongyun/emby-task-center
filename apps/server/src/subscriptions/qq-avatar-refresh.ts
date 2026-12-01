import { and, asc, eq, isNotNull, or } from "drizzle-orm";
import type { AppDatabase } from "@emby-task-center/database/client";
import { submissionUsers } from "@emby-task-center/database/schema";
import type { EmbyClient } from "../integrations/emby-client";
import { workflowLog, type WorkflowLogger } from "../logging/workflow-log";
import { readAccountMode } from "./account-mode";
import { syncMemberQqAvatar, type AvatarRefreshOutcome } from "./member-qq-avatar";
import { hasManagedQqAvatar, qqAvatarCandidateFields, qqAvatarRetryDeferred } from "./qq-avatar-retry";

const oneHour = 60 * 60_000;

export function startQqAvatarRefresh(options: {
  database: AppDatabase;
  emby: EmbyClient;
  logger: WorkflowLogger;
  intervalMs?: number;
  enabled?: () => boolean;
}) {
  const { database, emby, logger } = options;
  const controller = new AbortController();
  let running: Promise<void> | undefined;

  async function sweep() {
    if (!emby.configured || options.enabled?.() === false) return;
    const state = readAccountMode(database);
    const connection = emby.mediaStreamsCacheIdentity;
    const userMode = state.mode === "user";
    function canRun(memberId?: number): boolean {
      if (controller.signal.aborted || options.enabled?.() === false || connection !== emby.mediaStreamsCacheIdentity)
        return false;
      const current = readAccountMode(database);
      if (current.mode !== state.mode || current.revision !== state.revision) return false;
      return (
        !userMode ||
        (current.embySyncReady &&
          current.embySyncServerId === state.embySyncServerId &&
          (memberId === undefined || !current.embySyncReviewIds.includes(memberId)))
      );
    }

    if (userMode) {
      if (!state.embySyncReady || !state.embySyncServerId) return;
      const info = await emby.systemInfo().catch(() => null);
      if (info?.id !== state.embySyncServerId || !canRun()) return;
    }
    const members = database
      .select(qqAvatarCandidateFields)
      .from(submissionUsers)
      .where(
        and(
          userMode ? undefined : eq(submissionUsers.enabled, true),
          isNotNull(submissionUsers.qqNumber),
          isNotNull(submissionUsers.embyUserId),
          or(
            eq(submissionUsers.qqAvatarSyncStatus, "unavailable"),
            and(
              isNotNull(submissionUsers.qqAvatarSyncedTag),
              eq(submissionUsers.qqAvatarSyncedEmbyUserId, submissionUsers.embyUserId),
            ),
          ),
        ),
      )
      .orderBy(asc(submissionUsers.id))
      .all()
      .filter(
        (member) =>
          (!userMode || !state.embySyncReviewIds.includes(member.id)) && !qqAvatarRetryDeferred(database, member),
      );
    if (!members.length) return;

    const log = workflowLog(logger, "qq-avatar");
    const started = Date.now();
    const totals: Record<AvatarRefreshOutcome, number> = {
      updated: 0,
      unchanged: 0,
      preserved: 0,
      unavailable: 0,
      failed: 0,
      skipped: 0,
    };
    log.write("info", "avatar_refresh_started", `开始定时检查 QQ 头像，本轮 ${members.length} 位会员`, {
      total: members.length,
    });
    let checked = 0;
    for (const member of members) {
      const { id } = member;
      if (!canRun()) break;
      try {
        const managed = hasManagedQqAvatar(member);
        const outcome = await syncMemberQqAvatar(database, emby, id, {
          managedOnly: managed,
          missingOnly: !managed,
          signal: controller.signal,
          canRun: () => canRun(id),
          log,
        });
        totals[outcome]++;
      } catch {
        totals.failed++;
        log.write("warn", "avatar_refresh_member_failed", `会员 #${id} 的头像检查失败`, { memberId: id });
      }
      checked++;
      if (checked % 25 === 0 && checked < members.length) {
        log.write("info", "avatar_refresh_progress", `已检查 ${checked} / ${members.length} 位会员`, { checked });
      }
    }
    const stopped = !canRun();
    log.write(
      totals.failed ? "warn" : "info",
      stopped ? "avatar_refresh_stopped" : "avatar_refresh_finished",
      `${stopped ? "检查已停止" : "检查完成"}，已检查 ${checked} 位，更新 ${totals.updated} 位，无变化 ${totals.unchanged} 位，失败 ${totals.failed} 位`,
      { checked, ...totals },
      Date.now() - started,
    );
  }

  function run() {
    if (controller.signal.aborted) return Promise.resolve();
    if (!running) {
      running = sweep()
        .catch(() => {
          workflowLog(logger, "qq-avatar").write("error", "avatar_refresh_failed", "读取定时头像检查名单失败");
        })
        .finally(() => {
          running = undefined;
        });
    }
    return running;
  }

  const timer = setInterval(() => {
    void run();
  }, options.intervalMs ?? oneHour);
  timer.unref();
  function stop() {
    clearInterval(timer);
    controller.abort();
  }
  return {
    run,
    stop,
    async close() {
      stop();
      await running;
    },
  };
}
