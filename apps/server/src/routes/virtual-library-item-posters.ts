import type { Express } from "express";
import type { EmbyClient } from "../integrations/emby-client";
import type { VirtualLibraryStore } from "../virtual-libraries/store";

const supportedImages = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "image/avif", "image/bmp"]);

/** Only an Emby item belonging to the administrator's selected virtual library can be fetched. */
export function registerVirtualLibraryItemPosters(
  app: Express,
  store: VirtualLibraryStore,
  readImage: NonNullable<EmbyClient["image"]>,
): void {
  app.get("/api/virtual-libraries/:id/items/:itemId/poster", async (request, response) => {
    const libraryId = String(request.params.id);
    const itemId = String(request.params.itemId);
    if (itemId === "." || itemId === ".." || !store.hasItem(libraryId, itemId)) {
      response.status(404).json({ error: "virtual_library_item_not_found" });
      return;
    }
    const controller = new AbortController();
    const cancel = () => {
      if (!response.writableEnded) controller.abort();
    };
    response.once("close", cancel);
    try {
      const image = await readImage(itemId, "Primary", controller.signal);
      if (controller.signal.aborted) return;
      const contentType = image?.contentType.split(";", 1)[0]?.trim().toLowerCase();
      if (
        !image?.body.length ||
        !contentType ||
        !supportedImages.has(contentType) ||
        !store.hasItem(libraryId, itemId)
      ) {
        response.status(404).json({ error: "poster_not_found" });
        return;
      }
      response
        .set({ "Content-Type": contentType, "Cache-Control": "private, no-cache", "X-Content-Type-Options": "nosniff" })
        .send(image.body);
    } finally {
      response.off("close", cancel);
    }
  });
}
