import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { AppDatabase } from "@emby-task-center/database/client";
import type { TencentAnimeSyncStatus } from "@emby-task-center/contracts/tencent-anime";

const leaseMs = 90_000;
const empty = (): TencentAnimeSyncStatus => ({
  phase: "idle",
  startedAt: null,
  finishedAt: null,
  processed: 0,
  total: 0,
  failed: 0,
  currentTitle: null,
  interrupted: false,
});
interface Row {
  owner: string | null;
  lease_until: number | null;
  epoch: number;
  payload_json: string | null;
}

export function createTencentSyncState(database: AppDatabase, now: () => number = Date.now) {
  const read = () =>
    database.get<Row>(sql`SELECT owner,lease_until,epoch,payload_json FROM tencent_anime_sync WHERE id=1`);
  const status = (row = read()): TencentAnimeSyncStatus => {
    try {
      return row?.payload_json ? { ...empty(), ...JSON.parse(row.payload_json) } : empty();
    } catch {
      return { ...empty(), interrupted: true };
    }
  };
  return {
    snapshot() {
      const row = read();
      const active = !!row?.owner && (row.lease_until ?? 0) > now();
      const result = status(row);
      return {
        syncing: active,
        sync:
          !active && result.phase !== "idle"
            ? { ...result, phase: "idle" as const, currentTitle: null, interrupted: true }
            : result,
      };
    },
    claim() {
      return database.transaction(
        () => {
          database.run(sql`INSERT OR IGNORE INTO tencent_anime_sync(id,epoch) VALUES(1,0)`);
          const before = read()!;
          if (before.owner && (before.lease_until ?? 0) > now()) return null;
          const owner = randomUUID();
          const epoch = before.epoch;
          let progress: TencentAnimeSyncStatus = {
            ...empty(),
            startedAt: new Date(now()).toISOString(),
            finishedAt: status(before).finishedAt,
            phase: "boards",
            interrupted: status(before).phase !== "idle",
          };
          database.run(sql`UPDATE tencent_anime_sync SET owner=${owner},lease_until=${now() + leaseMs},
          payload_json=${JSON.stringify(progress)} WHERE id=1`);
          const held = () => {
            const row = read();
            return row?.owner === owner && row.epoch === epoch && (row.lease_until ?? 0) > now();
          };
          const update = (patch: Partial<TencentAnimeSyncStatus>) => {
            progress = { ...progress, ...patch };
            return (
              database.run(sql`UPDATE tencent_anime_sync SET payload_json=${JSON.stringify(progress)}
            WHERE id=1 AND owner=${owner} AND epoch=${epoch} AND lease_until>${now()}`).changes > 0
            );
          };
          return {
            held,
            update,
            renew() {
              return (
                database.run(sql`UPDATE tencent_anime_sync SET lease_until=${now() + leaseMs}
              WHERE id=1 AND owner=${owner} AND epoch=${epoch} AND lease_until>${now()}`).changes > 0
              );
            },
            finish(interrupted: boolean) {
              progress = {
                ...progress,
                phase: "idle",
                currentTitle: null,
                finishedAt: new Date(now()).toISOString(),
                interrupted,
              };
              database.run(sql`UPDATE tencent_anime_sync SET owner=NULL,lease_until=NULL,payload_json=${JSON.stringify(progress)}
              WHERE id=1 AND owner=${owner} AND epoch=${epoch}`);
            },
          };
        },
        { behavior: "immediate" },
      );
    },
    revoke() {
      const progress = { ...status(), phase: "idle", currentTitle: null, interrupted: !!read()?.owner };
      database.run(sql`UPDATE tencent_anime_sync SET owner=NULL,lease_until=NULL,epoch=epoch+1,
        payload_json=${JSON.stringify(progress)} WHERE id=1`);
    },
  };
}
