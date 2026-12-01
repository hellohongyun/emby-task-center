import { and, count, eq, isNotNull } from "drizzle-orm";
import type { Express, Request, Response } from "express";

import type { AppDatabase } from "@emby-task-center/database/client";
import { libraryItems, mediaRoots } from "@emby-task-center/database/schema";
import { listSubmissionUsers } from "../subscriptions/membership";

export interface DashboardSummary {
  library: { roots: number; items: number; matched: number; unmatched: number };
  members: { total: number; active: number; expiring: number; expired: number; concurrencyActive: number };
}

/** 首页数据总览：聚合一屏可读的运营指标，全部来自本地 DB，不依赖 Emby 网络、不阻塞。 */
export function getDashboardSummary(database: AppDatabase): DashboardSummary {
  const libItems = database
    .select({ n: count() })
    .from(libraryItems)
    .innerJoin(mediaRoots, eq(libraryItems.mediaRootId, mediaRoots.id))
    .where(eq(mediaRoots.enabled, true))
    .get()!.n;
  const libMatched = database
    .select({ n: count() })
    .from(libraryItems)
    .innerJoin(mediaRoots, eq(libraryItems.mediaRootId, mediaRoots.id))
    .where(and(eq(mediaRoots.enabled, true), isNotNull(libraryItems.mediaItemId)))
    .get()!.n;
  const libRoots = database.select({ n: count() }).from(mediaRoots).where(eq(mediaRoots.enabled, true)).get()!.n;

  const members = listSubmissionUsers(database);

  return {
    library: { roots: libRoots, items: libItems, matched: libMatched, unmatched: libItems - libMatched },
    members: {
      total: members.length,
      active: members.filter((m) => m.status === "active").length,
      expiring: members.filter((m) => m.status === "expiring").length,
      expired: members.filter((m) => m.status === "expired").length,
      concurrencyActive: members.filter((m) => m.concurrency.disabled || m.concurrency.overshooting).length,
    },
  };
}

export function registerDashboardRoutes(app: Express, database: AppDatabase): void {
  app.get("/api/dashboard", (_request: Request, response: Response) => {
    response.json({ summary: getDashboardSummary(database) });
  });
}
