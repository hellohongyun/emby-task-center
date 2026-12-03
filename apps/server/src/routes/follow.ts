import type { Express, Request, Response } from "express";
import { z } from "zod";
import {
  FollowEpisodeQuerySchema,
  FollowMappingSchema,
  FollowMatchSchema,
  FollowToggleSchema,
} from "@emby-task-center/contracts/follow";
import { FollowError, type FollowService } from "../follow/service";

const base = "/api/follow/libraries";

/** Register behind the admin session gate. The service scopes every library to its admin owner. */
export function registerFollowRoutes(app: Express, service: FollowService): void {
  function respond(response: Response, action: () => unknown, status = 200) {
    response.set("Cache-Control", "no-store");
    try {
      response.status(status).json(action());
    } catch (error) {
      if (!(error instanceof FollowError)) throw error;
      response.status(error.status).json({ error: error.code, message: error.message });
    }
  }

  function mutation<T>(schema: z.ZodType<T>, action: (id: string, value: T) => unknown, status = 202) {
    return (request: Request, response: Response) => {
      const parsed = schema.safeParse(request.body);
      if (!parsed.success) return void response.status(400).json({ error: "invalid_request" });
      respond(response, () => action(String(request.params.id), parsed.data), status);
    };
  }

  app.get(base, (_request, response) => respond(response, () => ({ libraries: service.list() })));
  app.get(`${base}/:id/episodes`, (request, response) => {
    const parsed = FollowEpisodeQuerySchema.safeParse(request.query);
    if (!parsed.success) return void response.status(400).json({ error: "invalid_request" });
    respond(response, () => service.getEpisodeDetails(String(request.params.id), parsed.data));
  });
  app.get(`${base}/:id`, (request, response) =>
    respond(response, () => ({ enabled: service.isEnabled(String(request.params.id)) })),
  );
  app.put(
    `${base}/:id`,
    mutation(
      FollowToggleSchema,
      (id, body) => {
        service.toggle(id, body.enabled);
        return { enabled: body.enabled };
      },
      200,
    ),
  );
  app.post(`${base}/:id/refresh`, (request, response) =>
    respond(
      response,
      () => {
        service.refresh(String(request.params.id));
        return { ok: true };
      },
      202,
    ),
  );
  app.put(
    `${base}/:id/mapping`,
    mutation(FollowMappingSchema, (id, body) => {
      service.setMapping(id, body);
      return { ok: true };
    }),
  );
  app.put(
    `${base}/:id/match`,
    mutation(FollowMatchSchema, (id, body) => {
      service.setMatch(id, body);
      return { ok: true };
    }),
  );
}
