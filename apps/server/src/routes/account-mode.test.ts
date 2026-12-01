import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { concurrencyEscalationState, submissionUsers } from "@emby-task-center/database/schema";
import { createApp } from "../app";
import { staticCredentialVerifier } from "../auth/test-session";
import type { EmbyClient, EmbyUser } from "../integrations/emby-client";
import { createLibraryService } from "../library/service";
import { getSubmissionUserByEmail } from "../subscriptions/membership";
import { readAccountMode } from "../subscriptions/account-mode";
import { syncEmbyStreamLimit } from "../subscriptions/emby-account";
import { syncUserModeAccounts } from "../subscriptions/emby-user-import";
import { StreamLimitResolver } from "../subscriptions/stream-limits";
import { runMembershipReminders } from "../subscriptions/reminders";
import { buildVerificationEmail } from "../notifications/email-template";
import type { TmdbClient } from "../tmdb/client";

let db: DatabaseHandle;
let server: Server;
let base: string;
let adminCookie: string;
let users: EmbyUser[];
let emby: EmbyClient;
let upstreamFailure: boolean;
const password = "test-password";
let mailCode: string | undefined;
const updatePolicy = vi.fn<NonNullable<EmbyClient["updateUserPolicy"]>>();
const deliver = vi.fn(async (_email: string, subject: string, text: string) => {
  if (subject === buildVerificationEmail("123456", true).subject) mailCode = /\b(\d{6})\b/.exec(text)?.[1];
});

beforeEach(async () => {
  db = createDatabase(":memory:");
  users = [];
  upstreamFailure = false;
  mailCode = undefined;
  deliver.mockClear();
  updatePolicy.mockReset();
  updatePolicy.mockImplementation(async (id, policy) => {
    const user = users.find((entry) => entry.Id === id);
    if (user) user.Policy = policy;
  });
  emby = {
    configured: true,
    systemInfo: async () => ({ id: "fixture-emby", serverName: "Fixture", version: "1" }),
    verify: async () => true,
    listUsers: async () => {
      if (upstreamFailure) throw new Error("directory unavailable");
      return users;
    },
    listSessions: async () => [],
    createUser: async () => {
      throw new Error("unexpected account creation");
    },
    setUserPassword: async () => {
      throw new Error("unexpected password write");
    },
    updateUserPolicy: updatePolicy,
    deleteUser: async () => {
      throw new Error("unexpected account deletion");
    },
  };
  const app = createApp({
    database: db.db,
    auth: { sessionSecret: "test-session-secret", verifyCredentials: staticCredentialVerifier(password) },
    library: createLibraryService([]),
    tmdb: {} as TmdbClient,
    integrationServices: {
      emby,
      email: {
        configured: true,
        sendNotification: deliver,
        sendTest: async () => undefined,
        retryPending: async () => undefined,
      },
    },
  });
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const response = await call("/api/auth/login", { password });
  expect(response.status).toBe(200);
  adminCookie = (response.headers.get("set-cookie") ?? "").split(";")[0];
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  db.close();
});

function call(path: string, body?: unknown, options: { method?: string; cookie?: string } = {}) {
  return fetch(base + path, {
    method: options.method ?? (body === undefined ? "GET" : "POST"),
    headers: { "content-type": "application/json", ...(options.cookie ? { cookie: options.cookie } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function switchTo(mode: "member" | "user", clearEmbyLimits = false) {
  const previewResponse = await call(`/api/access-mode/preview?mode=${mode}`, undefined, { cookie: adminCookie });
  expect(previewResponse.status).toBe(200);
  const preview = await previewResponse.json();
  const response = await call(
    "/api/access-mode",
    { mode, previewToken: preview.previewToken, clearEmbyLimits },
    { method: "PUT", cookie: adminCookie },
  );
  expect(response.status).toBe(200);
  return { preview, changed: await response.json() };
}

function member(qq: string, expiresAt: string | null, enabled = true) {
  const timestamp = new Date().toISOString();
  const embyUserId = `u${qq}`;
  users.push({ Id: embyUserId, Name: qq, Policy: {} });
  return db.db
    .insert(submissionUsers)
    .values({
      email: `${qq}@qq.com`,
      embyUsername: qq,
      embyUserId,
      enabled,
      subscriptionExpiresAt: expiresAt,
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .returning()
    .get();
}

it("preserves the current membership default, previews the switch, and suspends legacy routes and jobs", async () => {
  const future = "2099-01-01T00:00:00.000Z";
  const past = "2020-01-01T00:00:00.000Z";
  const active = member("12345", future);
  const expired = member("23456", past);
  const frozen = member("34567", null);
  member("45678", null, false);
  const originalBinding = member("56789", null);
  const duplicateBinding = member("67890", null);
  db.db
    .update(submissionUsers)
    .set({ embyUserId: originalBinding.embyUserId })
    .where(eq(submissionUsers.id, duplicateBinding.id))
    .run();
  db.db
    .insert(concurrencyEscalationState)
    .values({
      memberId: frozen.id,
      disabledUntil: future,
      updatedAt: new Date().toISOString(),
    })
    .run();
  expect(await (await call("/api/public/access-mode")).json()).toEqual({ mode: "member" });
  expect((await call("/api/access-mode/preview?mode=user")).status).toBe(401);
  expect(
    (
      await call(
        "/api/access-mode",
        { mode: "user", previewToken: "0".repeat(64) },
        { method: "PUT", cookie: adminCookie },
      )
    ).status,
  ).toBe(409);
  const { preview } = await switchTo("user");
  expect(preview.eligible).toEqual([{ email: active.email, embyUserId: active.embyUserId }]);
  expect(preview.excluded.map((entry: { reason: string }) => entry.reason)).toEqual([
    "membership_expired",
    "member_frozen",
    "member_disabled",
    "conflict",
    "conflict",
  ]);
  expect((await call("/API/CARDS", undefined, { cookie: adminCookie })).status).toBe(409);
  expect((await call("/api/public/subscriptions/card/check", {})).status).toBe(409);
  expect((await call("/api/public/subscriptions/entry", { email: expired.email })).status).toBe(403);
  expect(
    (await call(`/api/submission-users/${expired.id}`, { enabled: true }, { method: "PUT", cookie: adminCookie }))
      .status,
  ).toBe(200);
  expect((await call("/api/public/subscriptions/entry", { email: expired.email })).status).toBe(200);
  expect(getSubmissionUserByEmail(db.db, expired.email)?.subscriptionExpiresAt).toBe(past);
  expect(await runMembershipReminders(db.db, undefined, new Date(), emby)).toBe(0);
  expect(new StreamLimitResolver(db.db, emby).isFrozen(frozen.embyUserId!)).toBe(false);
  expect(updatePolicy).not.toHaveBeenCalled();
  await switchTo("member");
  expect((await call("/api/cards", undefined, { cookie: adminCookie })).status).toBe(200);
  expect(await (await call("/api/public/access-mode")).json()).toEqual({ mode: "member" });
});

it("requires a fresh directory preview for initial import, preserves identity, and keeps users unlimited", async () => {
  users = [
    { Id: "selected", Name: "123456", Policy: {} },
    { Id: "disabled", Name: "654321", Policy: { IsDisabled: true } },
    { Id: "administrator", Name: "234567", Policy: { IsAdministrator: true } },
    { Id: "notQQ", Name: "tester@example.com", Policy: {} },
    { Id: "collisionA", Name: "777777", Policy: {} },
    { Id: "collisionB", Name: "777777@qq.com", Policy: {} },
  ];
  await switchTo("user");
  expect((await syncUserModeAccounts(db.db, emby, { automatic: true })).linked).toEqual([]);
  expect((await call("/api/submission-users/sync-emby", {}, { cookie: adminCookie })).status).toBe(409);
  const preview = await (await call("/api/access-mode/emby-preview", undefined, { cookie: adminCookie })).json();
  expect(preview.eligible).toMatchObject([
    { email: "234567@qq.com", embyUserId: "administrator", isAdministrator: true },
    { email: "123456@qq.com", embyUserId: "selected", isAdministrator: false },
  ]);
  expect(preview.excluded).toHaveLength(4);
  users[0].Name = "999999";
  expect(
    (await call("/api/submission-users/sync-emby", { previewToken: preview.previewToken }, { cookie: adminCookie }))
      .status,
  ).toBe(409);
  users[0].Name = "123456";
  const result = await call(
    "/api/submission-users/sync-emby",
    { previewToken: preview.previewToken },
    { cookie: adminCookie },
  );
  expect(result.status).toBe(200);
  expect(readAccountMode(db.db).embySyncReady).toBe(true);
  const access = await (await call("/api/access-mode", undefined, { cookie: adminCookie })).json();
  expect(access.embySync).toMatchObject({ status: "success", linked: 2, skipped: 4, error: null });
  const adminEmail = "234567@qq.com";
  expect(getSubmissionUserByEmail(db.db, adminEmail)).toMatchObject({
    qqNumber: "234567",
    embyUserId: "administrator",
    enabled: false,
  });
  expect((await call("/api/public/subscriptions/code", { email: adminEmail })).status).toBe(200);
  const userLogin = await call("/api/public/subscriptions/login", { email: adminEmail, code: mailCode });
  expect(userLogin.status).toBe(200);
  const userCookie = (userLogin.headers.get("set-cookie") ?? "").split(";")[0];
  const profile = await (
    await call("/api/public/subscriptions/member/profile", undefined, { cookie: userCookie })
  ).json();
  expect(profile.profile).toMatchObject({ qqNumber: "234567", avatarUrl: expect.stringContaining("nk=234567") });
  expect((await call("/api/access-mode", undefined, { cookie: userCookie })).status).toBe(401);
  const email = "123456@qq.com";
  expect(getSubmissionUserByEmail(db.db, email)).toMatchObject({
    qqNumber: "123456",
    embyUserId: "selected",
    subscriptionExpiresAt: null,
    embyMaxStreams: null,
  });
  expect((await call("/api/public/subscriptions/code", { email })).status).toBe(200);
  expect(mailCode).toMatch(/^\d{6}$/);
  const login = await call("/api/public/subscriptions/login", { email, code: mailCode });
  expect(login.status).toBe(200);
  const cookie = (login.headers.get("set-cookie") ?? "").split(";")[0];
  expect((await call("/api/public/virtual-libraries", undefined, { cookie })).status).toBe(200);
  expect((await call("/api/public/subscriptions/member/emby/password", { password }, { cookie })).status).toBe(409);
  users[0].Name = "223456";
  users.push({ Id: "next", Name: "345678", Policy: {} });
  expect((await syncUserModeAccounts(db.db, emby, { automatic: true })).linked).toMatchObject([
    { email: "345678@qq.com", embyUserId: "next", expiresAt: null },
  ]);
  expect(getSubmissionUserByEmail(db.db, "223456@qq.com")).toBeFalsy();
  users[0].Policy = { IsDisabled: true };
  upstreamFailure = true;
  await expect(syncUserModeAccounts(db.db, emby, { automatic: true })).rejects.toThrow("emby_import_failed");
  expect((await call("/api/public/virtual-libraries", undefined, { cookie })).status).toBe(200);
  upstreamFailure = false;
  await syncUserModeAccounts(db.db, emby, { automatic: true });
  expect((await call("/api/public/virtual-libraries", undefined, { cookie })).status).toBe(403);
  await switchTo("member");
  expect(await new StreamLimitResolver(db.db, emby, 1).limitFor("next")).toBeNull();
  expect(updatePolicy).not.toHaveBeenCalled();
  expect((await call("/api/public/subscriptions/entry", { email: adminEmail })).status).toBe(403);
  await switchTo("user");
  expect((await call("/api/public/subscriptions/entry", { email: adminEmail })).status).toBe(200);
});

it("clears only the verified application-written Emby limit on explicit confirmation", async () => {
  const owned = member("12345", null);
  const external = member("23456", null);
  users[1].Policy = { SimultaneousStreamLimit: 3, MaxStreamingBitrate: 100 };
  expect(await syncEmbyStreamLimit(db.db, emby, owned.embyUserId!, 2)).toBe(true);
  const { preview, changed } = await switchTo("user", true);
  expect(preview.affected).toMatchObject([
    { email: owned.email, reason: "owned_stream_limit", streamLimit: 2 },
    { email: external.email, reason: "upstream_limit_unchanged", streamLimit: 3 },
  ]);
  expect(changed.limitResults).toEqual([{ email: owned.email, result: "cleared" }]);
  expect(users[0].Policy?.SimultaneousStreamLimit).toBe(0);
  expect(users[1].Policy).toEqual({ SimultaneousStreamLimit: 3, MaxStreamingBitrate: 100 });
  expect(db.db.select().from(submissionUsers).where(eq(submissionUsers.id, owned.id)).get()).toBeDefined();
});
