import type { Express, Request, Response } from "express";
import { z } from "zod";
import type { AppDatabase } from "@emby-task-center/database/client";
import {
  AddVirtualLibraryItemsSchema,
  CreateVirtualLibrarySchema,
  UpdateVirtualLibrarySchema,
} from "@emby-task-center/contracts/virtual-library";
import {
  createVirtualLibraryStore,
  VirtualLibraryNotFoundError,
  type VirtualLibraryStore,
} from "../virtual-libraries/store";
import { createVirtualLibrarySource, VirtualLibrarySourceError } from "../virtual-libraries/source";
import { VirtualLibraryTypeMismatchError } from "../virtual-libraries/type-validation";
import { repairVirtualMappings } from "../virtual-libraries/mapping-repair";
import { registerVirtualLibraryPosterRoutes } from "./virtual-library-posters";
import { registerVirtualLibraryItemPosters } from "./virtual-library-item-posters";
import type { EmbyClient } from "../integrations/emby-client";

const sourceQuerySchema = z.object({
  searchTerm: z.string().optional(),
  parentId: z.string().optional(),
  types: z.enum(["Movie", "Series", "Movie,Series"]).optional(),
  startIndex: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).default(50),
});

/** 注册在管理员登录门后；此管理接口只维护虚拟库及关联，不修改原 Emby 媒体。 */
export function registerVirtualLibraryRoutes(
  app: Express,
  options: {
    database: AppDatabase;
    source?: ReturnType<typeof createVirtualLibrarySource>;
    base?: string;
    storeForRequest?: (request: Request) => VirtualLibraryStore;
    sourceForRequest?: (request: Request) => ReturnType<typeof createVirtualLibrarySource>;
    prepareCreate?: (request: Request) => Promise<((id: string) => void) | undefined>;
    readItemPoster?: EmbyClient["image"];
  },
): void {
  const defaultStore = createVirtualLibraryStore(options.database);
  const storeFor = options.storeForRequest ?? (() => defaultStore);
  const sourceFor = options.sourceForRequest ?? (() => options.source ?? createVirtualLibrarySource(options.database));
  const base = options.base ?? "/api/virtual-libraries";
  registerVirtualLibraryPosterRoutes(app, storeFor, base);
  if (options.readItemPoster) registerVirtualLibraryItemPosters(app, defaultStore, options.readItemPoster);
  function fail(response: Response, error: unknown) {
    if (error instanceof VirtualLibraryNotFoundError) {
      response.status(404).json({ error: "virtual_library_not_found", message: error.message });
    } else if (error instanceof VirtualLibraryTypeMismatchError) {
      response.status(400).json({ error: "virtual_library_type_mismatch", message: error.message });
    } else if (error instanceof VirtualLibrarySourceError) {
      response.status(error.status).json({ error: "emby_source_unavailable", message: error.message });
    } else throw error;
  }

  app.get(`${base}/source-libraries`, async (request, response) => {
    const source = sourceFor(request);

    try {
      response.json({ items: await source.libraries() });
    } catch (error) {
      fail(response, error);
    }
  });
  app.get(`${base}/source-items`, async (request, response) => {
    const source = sourceFor(request);

    const parsed = sourceQuerySchema.safeParse(request.query);
    if (!parsed.success) return void response.status(400).json({ error: "invalid_request" });
    try {
      response.json(await source.search(parsed.data));
    } catch (error) {
      fail(response, error);
    }
  });
  app.get(base, (request, response) => {
    const store = storeFor(request);

    response.json({ libraries: store.list() });
  });
  app.post(base, async (request, response) => {
    const store = storeFor(request);

    const parsed = CreateVirtualLibrarySchema.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: "invalid_request" });
    const applyOrder = await options.prepareCreate?.(request);
    const library = options.database.transaction(() => {
      const created = store.create(parsed.data);
      applyOrder?.(created.id);
      return created;
    });
    response.status(201).json({ library });
  });
  app.patch(`${base}/:id`, (request, response) => {
    const store = storeFor(request);

    const parsed = UpdateVirtualLibrarySchema.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: "invalid_request" });
    try {
      response.json({ library: store.update(String(request.params.id), parsed.data) });
    } catch (error) {
      fail(response, error);
    }
  });
  app.delete(`${base}/:id`, (request, response) => {
    const store = storeFor(request);

    if (!store.remove(String(request.params.id))) {
      return void response.status(404).json({ error: "virtual_library_not_found" });
    }
    response.status(204).end();
  });
  app.get(`${base}/:id/items`, async (request, response) => {
    const store = storeFor(request);
    const source = sourceFor(request);

    const id = String(request.params.id);
    if (!store.get(id)) return void response.status(404).json({ error: "virtual_library_not_found" });
    try {
      const result = await repairVirtualMappings(store, id, source);
      response.json(result.issues.length ? result : { items: result.items });
    } catch (error) {
      fail(response, error);
    }
  });
  app.post(`${base}/:id/items`, async (request, response) => {
    const store = storeFor(request);
    const source = sourceFor(request);

    const parsed = AddVirtualLibraryItemsSchema.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: "invalid_request" });
    const id = String(request.params.id);
    if (!store.get(id)) return void response.status(404).json({ error: "virtual_library_not_found" });
    try {
      const items = await source.getItems(parsed.data.itemIds);
      if (items.some((item) => !["Movie", "Series"].includes(item.type))) {
        return void response.status(400).json({
          error: "virtual_library_work_required",
          message: "请选择电影或整部剧集，不支持单独加入季、分集或其他类型。",
        });
      }
      response.json({ items: store.addItems(id, items) });
    } catch (error) {
      fail(response, error);
    }
  });
  app.delete(`${base}/:id/items/:itemId`, (request, response) => {
    const store = storeFor(request);

    try {
      store.removeItem(String(request.params.id), String(request.params.itemId));
      response.status(204).end();
    } catch (error) {
      fail(response, error);
    }
  });
}
