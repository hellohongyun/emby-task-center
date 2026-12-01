import type { Express } from "express";
import { z } from "zod";
import {
  tencentAnimeMatchSchema,
  tencentAnimeSettingsSchema,
  tencentAvailabilityStatuses,
  tencentBoards,
  tencentCategories,
} from "@emby-task-center/contracts/tencent-anime";
import type { TencentAnimeService } from "../tencent/service";

const querySchema = z.object({
  category: z.enum(tencentCategories).default("anime"),
  board: z.enum(["all", ...tencentBoards]).default("all"),
  scope: z.enum(["current", "all"]).default("current"),
  status: z.enum(["all", ...tencentAvailabilityStatuses]).default("all"),
  q: z.string().max(200).default(""),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(24),
});

export function registerTencentAnimeRoutes(app: Express, service: TencentAnimeService) {
  app.get("/api/tencent-anime", (request, response) => {
    const parsed = querySchema.safeParse(request.query);
    if (!parsed.success) return void response.status(400).json({ error: "invalid_query" });
    response.setHeader("Cache-Control", "no-store");
    response.json(service.catalog(parsed.data));
  });
  app.get("/api/tencent-anime/candidates", (request, response) => {
    const parsed = z
      .string()
      .max(200)
      .safeParse(request.query.q ?? "");
    if (!parsed.success) return void response.status(400).json({ error: "invalid_query" });
    const type = z.enum(["tv", "movie"]).safeParse(request.query.mediaType ?? "tv");
    if (!type.success) return void response.status(400).json({ error: "invalid_query" });
    response.json({ items: service.candidates(parsed.data, type.data) });
  });
  app.put("/api/tencent-anime/settings", (request, response) => {
    const parsed = tencentAnimeSettingsSchema.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: "invalid_settings" });
    response.json({ settings: service.updateSettings(parsed.data) });
  });
  app.put("/api/tencent-anime/:id/match", (request, response) => {
    const category = z.enum(tencentCategories).safeParse(request.query.category ?? "anime");
    if (!category.success) return void response.status(400).json({ error: "invalid_query" });
    const parsed = tencentAnimeMatchSchema.safeParse(request.body);
    if (!parsed.success) return void response.status(400).json({ error: "invalid_binding" });
    try {
      service.setMatch(String(request.params.id), parsed.data, category.data);
      response.json({ ok: true });
    } catch (error) {
      const missing = error instanceof Error && error.message === "tencent_work_not_found";
      response.status(missing ? 404 : 400).json({ error: missing ? "tencent_work_not_found" : "invalid_emby_binding" });
    }
  });
  app.post("/api/tencent-anime/sync", (_request, response) => {
    void service.sync({ force: true });
    response.status(202).json({ ok: true });
  });
}
