import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { createDatabase, type DatabaseHandle } from "@emby-task-center/database/client";
import { createTencentSyncState } from "./sync-state";

let directory = "";
const handles: DatabaseHandle[] = [];
afterEach(() => {
  for (const handle of handles.splice(0)) handle.close();
  if (directory) {
    if (dirname(directory) !== tmpdir()) throw new Error("unsafe_test_cleanup");
    rmSync(directory, { recursive: true, force: true });
    directory = "";
  }
});

function setup() {
  directory = mkdtempSync(join(tmpdir(), "tencent-lease-"));
  const first = createDatabase(join(directory, "app.db"));
  const second = createDatabase(join(directory, "app.db"));
  handles.push(first, second);
  let time = Date.parse("2026-11-29T00:00:00Z");
  return {
    first: createTencentSyncState(first.db, () => time),
    second: createTencentSyncState(second.db, () => time),
    advance(ms: number) {
      time += ms;
    },
  };
}

it("allows one connection to synchronize and publishes real progress to other connections", () => {
  const { first, second } = setup();
  const lease = first.claim()!;
  expect(second.claim()).toBeNull();
  lease.update({ phase: "details", total: 24, processed: 3, failed: 1, currentTitle: "测试动漫" });
  expect(second.snapshot()).toMatchObject({
    syncing: true,
    sync: { phase: "details", total: 24, processed: 3, failed: 1 },
  });
  lease.finish(false);
  expect(second.snapshot()).toMatchObject({
    syncing: false,
    sync: { phase: "idle", processed: 3, interrupted: false },
  });
  expect(second.claim()).not.toBeNull();
});

it("recovers an expired process and rejects its late updates and renewal", () => {
  const { first, second, advance } = setup();
  const old = first.claim()!;
  old.update({ phase: "details", total: 5, processed: 2 });
  advance(90_001);
  expect(second.snapshot()).toMatchObject({ syncing: false, sync: { interrupted: true } });
  const fresh = second.claim()!;
  expect(fresh).not.toBeNull();
  expect(first.snapshot().sync.interrupted).toBe(true);
  expect(old.held()).toBe(false);
  expect(old.renew()).toBe(false);
  expect(old.update({ processed: 99 })).toBe(false);
  old.finish(false);
  expect(first.snapshot().syncing).toBe(true);
  fresh.finish(false);
  expect(first.snapshot().sync.interrupted).toBe(false);
});

it("revokes an in-flight owner when synchronization is disabled from another connection", () => {
  const { first, second } = setup();
  const old = first.claim()!;
  second.revoke();
  expect(old.held()).toBe(false);
  expect(old.update({ processed: 99 })).toBe(false);
  expect(second.snapshot()).toMatchObject({ syncing: false, sync: { interrupted: true } });
  const fresh = second.claim()!;
  old.finish(true);
  expect(first.snapshot().syncing).toBe(true);
  fresh.finish(false);
});

it("keeps a slow but healthy synchronization owned through heartbeat renewal", () => {
  const { first, second, advance } = setup();
  const lease = first.claim()!;
  advance(60_000);
  expect(lease.renew()).toBe(true);
  advance(60_000);
  expect(lease.held()).toBe(true);
  expect(second.claim()).toBeNull();
  lease.finish(false);
});
