import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase } from "@emby-task-center/database/client";
import { submissionUsers } from "@emby-task-center/database/schema";
import { expect, it, vi } from "vitest";
import { createEmbyClient, type EmbyUser } from "../integrations/emby-client";
import { writeSettings } from "../settings/store";
import { readAccountMode, writeAccountMode } from "./account-mode";
import { syncUserModeAccounts } from "./emby-user-import";
import { drainQqAvatarSync, syncMemberQqAvatar } from "./member-qq-avatar";
import { getSubmissionUserByEmail } from "./membership";
import * as qqAvatarImage from "./qq-avatar-image";
import { startQqAvatarRefresh } from "./qq-avatar-refresh";

it("repairs and retries missing Emby avatars on automatic user sync in development mode", async () => {
  const database = createDatabase(":memory:");
  const db = database.db;
  const avatars = new Map<string, string | null>([
    ["missing", null],
    ["custom", "custom-tag"],
    ["managed", "managed-tag"],
  ]);
  const users: EmbyUser[] = [
    { Id: "missing", Name: "123456", Policy: {} },
    { Id: "custom", Name: "234567", Policy: {} },
    { Id: "managed", Name: "345678", Policy: {} },
  ];
  const newAvatar = new Uint8Array([0xff, 0xd8, 0xff, 0x0a, 0xff, 0xd9]);
  const attempts: Array<{ id: string; base64: string }> = [];
  const uploadedImages = new Map<string, Uint8Array<ArrayBuffer>>();
  let rejectUpload = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      if (url.hostname === "q1.qlogo.cn") return new Response(newAvatar, { headers: { "content-type": "image/jpeg" } });
      if (url.pathname === "/emby/System/Info") return Response.json({ Id: "fixture-server" });
      if (url.pathname === "/emby/Users") return Response.json(users);
      const [, id, image] = /^\/emby\/Users\/([^/]+)(\/Images\/Primary)?$/.exec(url.pathname) ?? [];
      if (!id || !avatars.has(id)) return new Response(null, { status: 404 });
      if (!image) return Response.json({ Id: id, PrimaryImageTag: avatars.get(id) });
      if (init?.method !== "POST") {
        const uploaded = uploadedImages.get(id);
        return uploaded && url.searchParams.get("tag") === avatars.get(id)
          ? new Response(uploaded, { headers: { "content-type": "image/jpeg" } })
          : new Response(null, { status: 404 });
      }
      const base64 = String(init.body);
      attempts.push({ id, base64 });
      if (rejectUpload) return new Response(null, { status: 403 });
      avatars.set(id, "filled-tag");
      uploadedImages.set(id, Uint8Array.from(Buffer.from(base64, "base64")));
      return new Response(null, { status: 200 });
    }),
  );
  try {
    const timestamp = new Date().toISOString();
    db.insert(submissionUsers)
      .values(
        users.map((user) => ({
          email: `${user.Name}@qq.com`,
          qqNumber: user.Name,
          embyUsername: user.Name,
          embyUserId: user.Id,
          qqAvatarSyncStatus: "pending" as const,
          ...(user.Id === "managed" ? { qqAvatarSyncedTag: "managed-tag", qqAvatarSyncedEmbyUserId: user.Id } : {}),
          createdAt: timestamp,
          updatedAt: timestamp,
        })),
      )
      .run();
    writeSettings(db, { "development.enabled": true });
    writeAccountMode(
      db,
      { ...readAccountMode(db), mode: "user", embySyncReady: true, embySyncServerId: "fixture-server" },
      "admin",
    );
    const emby = createEmbyClient({ baseUrl: "http://emby.local", apiKey: "local-key" });
    const missing = () => getSubmissionUserByEmail(db, "123456@qq.com");

    const result = await syncUserModeAccounts(db, emby, { automatic: true });
    expect(result.linked).toEqual([]);
    expect(result.adopted).toEqual([]);
    await vi.waitFor(() => {
      expect(missing()?.qqAvatarSyncStatus).toBe("failed");
      expect(getSubmissionUserByEmail(db, "234567@qq.com")?.qqAvatarSyncStatus).toBe("preserved");
      expect(getSubmissionUserByEmail(db, "345678@qq.com")?.qqAvatarSyncStatus).toBe("synced");
    });
    expect(avatars.get("missing")).toBeNull();

    rejectUpload = false;
    await syncUserModeAccounts(db, emby, { automatic: true });
    await vi.waitFor(() =>
      expect(missing()).toMatchObject({
        qqAvatarSyncStatus: "synced",
        qqAvatarSyncedTag: "filled-tag",
        qqAvatarSyncedEmbyUserId: "missing",
      }),
    );
    expect(attempts).toEqual([
      { id: "missing", base64: Buffer.from(newAvatar).toString("base64") },
      { id: "missing", base64: Buffer.from(newAvatar).toString("base64") },
    ]);
    expect(avatars.get("custom")).toBe("custom-tag");
    expect(avatars.get("managed")).toBe("managed-tag");
  } finally {
    vi.unstubAllGlobals();
    database.close();
  }
});

it("persists default-image cooldowns across restarts and allows manual retries", async () => {
  const directory = mkdtempSync(join(tmpdir(), "emby-avatar-repair-"));
  const databasePath = join(directory, "app.sqlite");
  let database = createDatabase(databasePath);
  const dayMs = 24 * 60 * 60_000;
  const minuteMs = 60_000;
  const started = Date.parse("2026-11-28T00:00:00Z");
  const avatar = Buffer.from("ffd8ff0affd9", "hex");
  let tag: string | null = null;
  let remoteServerId = "fixture-server";
  const qqFetch = vi.spyOn(qqAvatarImage, "fetchQqAvatar").mockResolvedValue(null);
  const emby = createEmbyClient({ baseUrl: "http://emby.local", apiKey: "local-key" });
  const fetch = vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input);
    if (url.pathname === "/emby/System/Info") return Response.json({ Id: remoteServerId });
    if (url.pathname === "/emby/Users") return Response.json([{ Id: "missing", Name: "123456", Policy: {} }]);
    if (url.pathname === "/emby/Users/missing") return Response.json({ Id: "missing", PrimaryImageTag: tag });
    expect(url.pathname).toBe("/emby/Users/missing/Images/Primary");
    if (init?.method === "POST") {
      expect(Buffer.from(String(init.body), "base64")).toEqual(avatar);
      tag = "restored-tag";
      return new Response(null, { status: 200 });
    }
    return new Response(new Uint8Array(avatar), { headers: { "content-type": "image/jpeg" } });
  });
  vi.stubGlobal("fetch", fetch);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(started);

  const member = () => getSubmissionUserByEmail(database.db, "123456@qq.com");
  async function runUserSync() {
    await syncUserModeAccounts(database.db, emby, { automatic: true });
    await drainQqAvatarSync(database.db);
  }

  try {
    writeAccountMode(
      database.db,
      { ...readAccountMode(database.db), mode: "user", embySyncReady: true, embySyncServerId: remoteServerId },
      "admin",
    );
    await runUserSync();
    expect(member()?.qqAvatarSyncStatus).toBe("unavailable");
    expect(qqFetch).toHaveBeenCalledTimes(1);

    database.close();
    database = createDatabase(databasePath);
    const id = member()!.id;
    vi.setSystemTime(started + 10 * minuteMs);
    await runUserSync();
    expect(qqFetch).toHaveBeenCalledTimes(1);
    expect(await syncMemberQqAvatar(database.db, emby, id)).toBe("unavailable");
    expect(qqFetch).toHaveBeenCalledTimes(2);

    vi.setSystemTime(started + dayMs);
    await runUserSync();
    expect(qqFetch).toHaveBeenCalledTimes(2);
    vi.setSystemTime(started + 10 * minuteMs + dayMs);
    const scheduled = startQqAvatarRefresh({
      database: database.db,
      emby,
      logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    });
    try {
      remoteServerId = "different-server";
      await scheduled.run();
      expect(qqFetch).toHaveBeenCalledTimes(2);

      remoteServerId = "fixture-server";
      const state = readAccountMode(database.db);
      writeAccountMode(database.db, { ...state, embySyncReviewIds: [id] }, "admin");
      await scheduled.run();
      expect(qqFetch).toHaveBeenCalledTimes(2);
      writeAccountMode(database.db, state, "admin");

      qqFetch.mockResolvedValueOnce({ contentType: "image/jpeg", body: avatar });
      await runUserSync();
      expect(qqFetch).toHaveBeenCalledTimes(3);
      expect(member()).toMatchObject({ qqAvatarSyncStatus: "synced", qqAvatarSyncedTag: "restored-tag" });
    } finally {
      await scheduled.close();
    }
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    qqFetch.mockRestore();
    database.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
