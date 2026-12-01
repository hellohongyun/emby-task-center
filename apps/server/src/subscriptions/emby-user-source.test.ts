import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { appSettings, submissionUsers } from "@emby-task-center/database/schema";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EmbyClient, EmbyUser } from "../integrations/emby-client";
import { readAccountMode, writeAccountMode, userPortalError } from "./account-mode";
import { planEmbyUserImport, syncUserModeAccounts } from "./emby-user-import";
import { readEmbyUserDirectory } from "./emby-user-directory";
import { getEmbySyncStatus } from "./emby-user-sync-state";
import { getSubmissionUserByEmail } from "./membership";

let database: DatabaseHandle;
let serverId: string | null;
let users: EmbyUser[];
let emby: EmbyClient;
const user = (Id: string, Name: string): EmbyUser => ({ Id, Name, Policy: {} });
const preview = async () => planEmbyUserImport(database.db, await readEmbyUserDirectory(emby));
const confirm = async () => syncUserModeAccounts(database.db, emby, { previewToken: (await preview()).previewToken });
const automatic = () => syncUserModeAccounts(database.db, emby, { automatic: true });
const status = () => getEmbySyncStatus(database.db, emby);

beforeEach(() => {
  database = createDatabase(":memory:");
  serverId = "original-instance";
  users = [user("existing", "123456"), user("verified", "567890")];
  emby = {
    configured: true,
    systemInfo: async () => ({ id: serverId, serverName: "Fixture", version: "1" }),
    listUsers: vi.fn(async () => users),
    verify: async () => true,
  };
  writeAccountMode(database.db, { ...readAccountMode(database.db), mode: "user" }, "admin");
});

afterEach(() => database.close());

it("requires a verified first preview when upgrading existing user-mode settings", async () => {
  const oldState = {
    mode: "user",
    revision: 3,
    embySyncReady: true,
    withheldIds: [],
    unavailableEmbyIds: [],
    unlimitedIds: [],
  };
  database.db
    .update(appSettings)
    .set({ value: JSON.stringify(oldState) })
    .run();
  expect(status()).toMatchObject({ status: "awaiting_confirmation", awaitingFirstConfirmation: true });
  await automatic();
  expect(emby.listUsers).not.toHaveBeenCalled();
  await expect(syncUserModeAccounts(database.db, emby)).rejects.toThrow("emby_preview_required");
  expect((await confirm()).linked).toHaveLength(2);
  expect(readAccountMode(database.db).embySyncServerId).toBe("original-instance");
  expect(status()).toMatchObject({ status: "success", awaitingFirstConfirmation: false, linked: 2 });
});

it("preserves the last successful result and permissions during empty, failed and unverifiable directories", async () => {
  await confirm();
  const original = readAccountMode(database.db);
  const lastSuccessAt = status().lastSuccessAt;
  users = [];
  await expect(automatic()).rejects.toThrow("emby_directory_empty");
  const empty = await preview();
  expect(empty.warning).toBe("emby_directory_empty");
  await expect(syncUserModeAccounts(database.db, emby, { previewToken: empty.previewToken })).rejects.toThrow(
    "emby_directory_empty",
  );
  expect(status()).toMatchObject({ status: "confirmation_required", lastSuccessAt, linked: 2 });
  vi.mocked(emby.listUsers!).mockRejectedValueOnce(new Error("network failed"));
  await expect(automatic()).rejects.toThrow("emby_import_failed");
  expect(status()).toMatchObject({ status: "failed", lastSuccessAt, error: "emby_import_failed" });
  users = [{ Id: "existing", Name: "123456" }];
  await expect(automatic()).rejects.toThrow("emby_import_failed");
  serverId = null;
  expect((await preview()).warning).toBe("emby_server_unverified");
  await expect(automatic()).rejects.toThrow("emby_server_unverified");
  expect(readAccountMode(database.db).unavailableEmbyIds).toEqual(original.unavailableEmbyIds);
  expect(database.db.select().from(submissionUsers).all()).toHaveLength(2);
});

it("fences recycled IDs until old QQ identities match after explicit server replacement", async () => {
  await confirm();
  const oldPreview = await preview();
  const existing = getSubmissionUserByEmail(database.db, "123456@qq.com")!;
  const verified = getSubmissionUserByEmail(database.db, "567890@qq.com")!;
  serverId = "replacement-instance";
  users = [user("existing", "234567"), user("verified", "567890"), user("new", "345678")];
  await expect(automatic()).rejects.toThrow("emby_server_changed");
  await expect(syncUserModeAccounts(database.db, emby, { previewToken: oldPreview.previewToken })).rejects.toThrow(
    "access_preview_changed",
  );
  expect(readAccountMode(database.db).unavailableEmbyIds).toEqual([]);
  const replacement = await preview();
  expect(replacement.warning).toBe("emby_server_changed");
  expect(replacement.unavailableEmbyIds).toEqual(["existing"]);
  expect((await confirm()).linked).toMatchObject([{ embyUserId: "new", email: "345678@qq.com" }]);
  await automatic();
  const state = readAccountMode(database.db);
  expect(state.embySyncServerId).toBe("replacement-instance");
  expect(state.embySyncReviewIds).toEqual([existing.id]);
  expect(userPortalError(state, existing)).toBe("member_disabled");
  expect(userPortalError(state, verified)).toBeNull();
  expect(getSubmissionUserByEmail(database.db, "234567@qq.com")).toBeFalsy();
  users[0] = user("existing", "123456");
  await automatic();
  expect(userPortalError(readAccountMode(database.db), existing)).toBeNull();
});

it("discards an in-flight result when the Emby instance or local settings change", async () => {
  await confirm();
  let resolveDirectory!: (value: EmbyUser[]) => void;
  vi.mocked(emby.listUsers!).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveDirectory = resolve;
      }),
  );
  const inFlight = automatic();
  await vi.waitFor(() => expect(resolveDirectory).toBeTypeOf("function"));
  expect(status().status).toBe("running");
  await expect(syncUserModeAccounts(database.db, emby)).rejects.toThrow("emby_import_in_progress");
  serverId = "different-instance";
  resolveDirectory([user("in-flight", "456789")]);
  await expect(inFlight).rejects.toThrow("emby_server_unverified");
  expect(getSubmissionUserByEmail(database.db, "456789@qq.com")).toBeFalsy();
});
