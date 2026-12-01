import type { Express } from "express";
import { TencentSystemLibraryUpdateSchema } from "@emby-task-center/contracts/tencent-system-library";
import type { AppDatabase } from "@emby-task-center/database/client";
import { createVirtualLibraryStore } from "../virtual-libraries/store";
import type { TencentSystemLibraryService } from "../virtual-libraries/tencent-system/service";
import { registerVirtualLibraryPosterRoutes } from "./virtual-library-posters";

/**
 * 腾讯榜单系统库的唯一写入口：名称、简介、上架状态和封面。
 * 成员由后台成员快照维护，手选库的加片/减片/改类型接口对系统库一律 404（它们只匹配手选库作用域）。
 */
export function registerTencentSystemLibraryRoutes(
  app: Express,
  options: { database: AppDatabase; service: TencentSystemLibraryService },
): void {
  const base = "/api/virtual-library-market/tencent";
  const store = createVirtualLibraryStore(options.database, { source: "tencent" });
  registerVirtualLibraryPosterRoutes(app, store, base);
  app.get(base, (_request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.json(options.service.adminCatalog());
  });
  app.post(`${base}/refresh`, (_request, response) => {
    void options.service.refresh().catch(() => undefined);
    response.status(202).json(options.service.adminCatalog());
  });
  app.put(`${base}/:id`, (request, response) => {
    const parsed = TencentSystemLibraryUpdateSchema.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: "invalid_request" });
    const library = options.service.update(String(request.params.id), parsed.data);
    if (!library) return void response.status(404).json({ error: "virtual_library_not_found" });
    response.json({ library, catalog: options.service.adminCatalog() });
  });
}
