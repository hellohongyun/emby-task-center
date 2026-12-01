import { embyAccessAllowed, syncMemberEmbyAccess } from "../subscriptions/emby-access";
/**
 * 会员（submission_users）管理接口。
 *
 * 历史：本文件原为 routes/submissions.ts，里面混住了「投稿审核」与「会员管理」两组路由，
 * 还顺带挂载 follow-admin / admin-content 两个无关模块。投稿功能删除后只留下会员部分，
 * 因此改名 members.ts；被顺带挂载的两个模块回到 app.ts 各自注册。
 *
 * 数据表为 submission_users，接口路径为 /api/submission-users。
 */
import { readId } from "./route-utils";
import { registerAdminMemberProfileRoutes } from "./member-profile";
import type { WorkflowLogger } from "../logging/workflow-log";
import { registerMemberRenewal } from "./member-renewal";
import { registerMemberReduction } from "./member-reduction";
import { registerMembershipDriveExpiry } from "./membership-drive-expiry";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { submissionUsers } from "@emby-task-center/database/schema";
import { readAccountMode, userMode, userPortalError, writeAccountMode } from "../subscriptions/account-mode";
import { syncUserModeAccounts } from "../subscriptions/emby-user-import";
import { sendAccountModeError } from "./account-mode";

import type { AppDatabase } from "@emby-task-center/database/client";
import type { EmailNotifier } from "../notifications/email-service";
import { readSetting } from "../settings/store";
import type { EmbyClient } from "../integrations/emby-client";
import { audit, canSendMail } from "../subscriptions/domain-utils";
import { sendMembershipEmail } from "../subscriptions/send-notifications";
import { provisionEmbyAccount, syncEmbyStreamLimit } from "../subscriptions/emby-account";
import { linkOrphanEmbyUsers } from "../subscriptions/emby-member-sync";
import { isMemberExpiryCleanupPending } from "../subscriptions/member-expiry-cleanup-guard";
import { restoreConcurrencyUser } from "../subscriptions/concurrency-escalation";
import { toMemberProfile } from "../subscriptions/member-profile";
import {
  addSubmissionUser,
  deleteSubmissionUser,
  getSubmissionUser,
  getSubmissionUserByEmail,
  listSubmissionUsers,
  updateSubmissionUser,
} from "../subscriptions/membership";

const userSchema = z.strictObject({
  email: z.string().trim().email().max(254),
  subscriptionExpiresAt: z.string().datetime().nullable().optional(),
  embyUsername: z.string().trim().max(100).nullable().optional(),
  embyMaxStreams: z.number().int().min(1).max(20).nullable().optional(),
  note: z.string().trim().max(200).nullable().optional(),
  /** 每日投稿入库额度（后台按人设置）。 */
  processPerDay: z.number().int().min(0).max(1000).optional(),
  /** 首批投稿入库额度（后台按人设置）。 */
  processFirstBatch: z.number().int().min(0).max(1000).optional(),
  /** 初始 Emby 密码（可选；留空则自动生成）。 */
  password: z.string().min(6).max(200).optional(),
});
const updateUserSchema = z.strictObject({
  subscriptionExpiresAt: z.string().datetime().nullable().optional(),
  embyUsername: z.string().trim().max(100).nullable().optional(),
  embyMaxStreams: z.number().int().min(1).max(20).nullable().optional(),
  note: z.string().trim().max(200).nullable().optional(),
  enabled: z.boolean().optional(),
  processPerDay: z.number().int().min(0).max(1000).optional(),
  processFirstBatch: z.number().int().min(0).max(1000).optional(),
});
const portalUserPatch = updateUserSchema.pick({ enabled: true, note: true });
const syncRequest = z.strictObject({ previewToken: z.string().length(64).optional() });

export interface MemberRouteOptions {
  database: AppDatabase;
  email?: EmailNotifier | undefined;
  emby?: EmbyClient | undefined;
  logger?: WorkflowLogger | undefined;
}

// P3：位置参数改为选项对象，调用点不再依赖参数顺序。
export function registerMemberRoutes(app: Express, options: MemberRouteOptions): void {
  const { database, email, emby } = options;
  registerMemberRenewal(app, options);
  registerMemberReduction(app, options);
  registerMembershipDriveExpiry(app, options);
  registerAdminMemberProfileRoutes(app, options);
  app.get("/api/submission-users", (_request: Request, response: Response) => {
    const state = readAccountMode(database);
    response.json({
      users: listSubmissionUsers(database).map((user) => ({
        ...user,
        profile: toMemberProfile(user),
        ...(state.mode === "user"
          ? {
              portalEnabled: !userPortalError(state, user),
              portalAccessReason:
                user.embyUserId && state.unavailableEmbyIds.includes(user.embyUserId)
                  ? "upstream_unavailable"
                  : state.withheldIds.includes(user.id)
                    ? "withheld"
                    : undefined,
            }
          : {}),
      })),
    });
  });

  /**
   * 手动同步：把 Emby 里还没绑定的账号收编成会员（规则见 subscriptions/emby-member-sync.ts）。
   * 定时任务每 10 分钟也会跑一次；这个入口用于"刚在 Emby 建完号，想立刻在后台看到"。
   */
  app.post("/api/submission-users/sync-emby", async (request: Request, response: Response) => {
    if (!userMode(database)) {
      return void response.json(
        await linkOrphanEmbyUsers(database, emby, undefined, options.logger, () => !userMode(database)),
      );
    }
    const parsed = syncRequest.safeParse(request.body ?? {});
    if (!parsed.success) return void response.status(400).json({ error: "invalid_request" });
    try {
      response.json(await syncUserModeAccounts(database, emby, { ...parsed.data, logger: options.logger }));
    } catch (error) {
      sendAccountModeError(error, response);
    }
  });

  app.post("/api/submission-users", async (request: Request, response: Response) => {
    if (userMode(database)) return void response.status(409).json({ error: "member_mode_required" });
    const parsed = userSchema.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: "invalid_request" });
    if (getSubmissionUserByEmail(database, parsed.data.email))
      return void response.status(409).json({ error: "email_exists" });
    const created = addSubmissionUser(database, {
      email: parsed.data.email,
      subscriptionExpiresAt: parsed.data.subscriptionExpiresAt ?? null,
      embyUsername: parsed.data.embyUsername ?? null,
      embyMaxStreams: parsed.data.embyMaxStreams ?? null,
      note: parsed.data.note ?? null,
      processPerDay: parsed.data.processPerDay,
      processFirstBatch: parsed.data.processFirstBatch,
    });
    // 自动开通 Emby 账号（若已配置 Emby 且该会员尚未关联）：建号、设随机密码、回写 embyUserId。
    let provisioned = false;
    if (emby?.configured && !created.embyUserId) {
      try {
        await provisionEmbyAccount(database, emby, created.email, parsed.data.password, options.logger);
        provisioned = true;
      } catch {
        /* 会员已建，Emby 开通失败不阻断（可稍后重设/单独建号） */
      }
    }
    audit(database, "admin", "member.added", "submission_user", created.id, undefined, { email: created.email });
    response.status(201).json({ user: getSubmissionUser(database, created.id), provisioned });
  });

  app.put("/api/submission-users/:id", async (request: Request, response: Response) => {
    const id = readId(request.params.id);
    if (id && userMode(database)) {
      const parsed = portalUserPatch.safeParse(request.body);
      if (!parsed.success) return void response.status(400).json({ error: "invalid_request" });
      const updated = database.transaction(
        (tx) => {
          const user = getSubmissionUser(tx, id);
          if (!user) return null;
          const state = readAccountMode(tx);
          const { enabled, note } = parsed.data;
          if (enabled !== undefined) {
            const withPermission = (ids: number[]) =>
              enabled ? ids.filter((storedId) => storedId !== id) : [...new Set([...ids, id])];
            writeAccountMode(
              tx,
              {
                ...state,
                withheldIds: withPermission(state.withheldIds),
                portalBlockedIds: withPermission(state.portalBlockedIds),
              },
              "admin",
            );
            audit(tx, "admin", "user.portal_access_changed", "submission_user", id, undefined, { enabled });
          }
          if (note !== undefined)
            tx.update(submissionUsers)
              .set({ note, updatedAt: new Date().toISOString() })
              .where(eq(submissionUsers.id, id))
              .run();
          return { ...getSubmissionUser(tx, id), portalEnabled: !userPortalError(readAccountMode(tx), user) };
        },
        { behavior: "immediate" },
      );
      if (!updated) return void response.status(404).json({ error: "user_not_found" });
      return void response.json({ user: updated });
    }
    const parsed = updateUserSchema.safeParse(request.body);
    if (!id || !parsed.success) return void response.status(400).json({ error: "invalid_request" });
    const { subscriptionExpiresAt, enabled, embyUsername } = parsed.data;
    const changesAccess = subscriptionExpiresAt !== undefined || enabled !== undefined || embyUsername !== undefined;
    const user = database.transaction(
      (tx) => {
        if (changesAccess && isMemberExpiryCleanupPending(tx, id)) return "member_cleanup_pending";
        const updated = updateSubmissionUser(tx, id, parsed.data);
        if (updated) audit(tx, "admin", "member.updated", "submission_user", id, undefined, { ...parsed.data });
        return updated;
      },
      { behavior: "immediate" },
    );
    if (user === "member_cleanup_pending") return void response.status(409).json({ error: user });
    if (!user) return void response.status(404).json({ error: "user_not_found" });
    // 若改了并发上限且已关联 Emby 账号，同步到 Emby 用户策略的 SimultaneousStreamLimit（Emby 原生拒绝超出的并发流）。
    if (user.embyUserId) {
      try {
        await syncEmbyStreamLimit(database, emby, user.embyUserId, user.embyMaxStreams);
      } catch {
        /* best-effort */
      }
    }
    if (
      parsed.data.enabled !== undefined ||
      (parsed.data.subscriptionExpiresAt !== undefined && !embyAccessAllowed(database, user.id))
    )
      await syncMemberEmbyAccess(database, emby, user.id);
    response.json({ user });
  });

  /**
   * 移除会员 = 会员记录 + 它的 Emby 账号，同一个动作删干净。
   *
   * 原先前端是两个按钮（「移除会员」删会员行、「删除」删 Emby 号）：只点前者会留下一个
   * 还能正常观看的 Emby 账号，等于没断服；只点后者会留下一个指向空号的会员行。
   * 现在合并成一个接口调用：先删 Emby 号（best-effort，Emby 不可达不阻断会员删除），
   * 再删会员行；Emby 侧没删掉时会在会员表里以孤儿行出现（member 为空那半行），可单独删。
   */
  app.delete("/api/submission-users/:id", async (request: Request, response: Response) => {
    if (userMode(database)) return void response.status(409).json({ error: "member_mode_required" });
    const id = readId(request.params.id);
    if (!id) return void response.status(400).json({ error: "invalid_id" });
    const user = getSubmissionUser(database, id);
    if (!user) return void response.status(404).json({ error: "user_not_found" });
    if (isMemberExpiryCleanupPending(database, id))
      return void response.status(409).json({ error: "member_cleanup_pending" });
    let embyDeleted = false;
    if (user.embyUserId && emby?.deleteUser) {
      try {
        await emby.deleteUser(user.embyUserId);
        embyDeleted = true;
      } catch {
        /* best-effort：Emby 不可达时仍要能移除会员 */
      }
    }
    const result = database.transaction(
      (tx) => {
        if (isMemberExpiryCleanupPending(tx, id)) return "member_cleanup_pending";
        if (!deleteSubmissionUser(tx, id)) return "user_not_found";
        audit(tx, "admin", "member.deleted", "submission_user", id, undefined, {
          email: user.email,
          embyUserId: user.embyUserId ?? null,
          embyDeleted,
        });
        return null;
      },
      { behavior: "immediate" },
    );
    if (result) return void response.status(result === "member_cleanup_pending" ? 409 : 404).json({ error: result });
    response.status(204).end();
  });

  // 管理员一键恢复：清除某会员的并发超限升级状态并重新启用其 Emby 账号。
  app.post("/api/submission-users/:id/restore", async (request: Request, response: Response) => {
    const id = readId(request.params.id);
    if (!id) return void response.status(400).json({ error: "invalid_id" });
    const user = getSubmissionUser(database, id);
    if (!user) return void response.status(404).json({ error: "user_not_found" });
    try {
      await restoreConcurrencyUser(database, emby, user);
    } catch (caught) {
      const error = caught instanceof Error ? caught.message : "member_restore_failed";
      return void response.status(error === "member_restore_blocked" ? 403 : 502).json({ error });
    }
    const fresh = getSubmissionUser(database, id);
    const { concurrency } = listSubmissionUsers(database).find((u) => u.id === id)!;
    response.json({ user: fresh, concurrency });
  });

  // 手动触发临期/到期提醒（管理员调试用，或由定时任务驱动）
  app.post("/api/submission-users/:id/remind", async (request: Request, response: Response) => {
    const id = readId(request.params.id);
    if (!id) return void response.status(400).json({ error: "invalid_id" });
    const user = getSubmissionUser(database, id);
    if (!user) return void response.status(404).json({ error: "user_not_found" });
    const sent = canSendMail(database, user.email, "membership_reminder")
      ? await sendMembershipEmail(email, user, new Date(), readSetting(database, "concurrencyPolicy.portalUrl")).catch(
          () => false,
        )
      : false;
    response.json({ sent: !!sent });
  });
}
