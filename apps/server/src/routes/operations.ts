import type { Express } from "express";
import type { LibraryService } from "../library/service";

export function registerOperationsRoutes(app: Express, library: LibraryService): void {
  app.get("/api/system/status", (_request, response) => {
    const roots = library.listRoots();
    const lastScanAt =
      roots
        .flatMap((root) => (root.lastScannedAt ? [root.lastScannedAt] : []))
        .sort()
        .at(-1) ?? null;
    response.json({
      rootCount: roots.length,
      lastScanAt,
      serverTime: new Date().toISOString(),
      serverTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
  });
}
