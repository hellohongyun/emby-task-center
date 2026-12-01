import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { MarketLibrary, MarketLibraryDetails } from "@emby-task-center/contracts/virtual-library-market";
import type { TencentSystemLibraryDetails } from "@emby-task-center/contracts/tencent-system-library";
import { startTencentMarketFixture, request, json, type TencentHttpFixture } from "./market-http-support";

interface MarketList {
  libraries: MarketLibrary[];
}
interface OrderView {
  items: Array<{ id: string; kind: string; source?: string }>;
  order: string[];
  hasPersonalOrder: boolean;
}

describe("tencent ranking system libraries in the existing market over HTTP", () => {
  let fixture: TencentHttpFixture;
  beforeEach(async () => {
    fixture = await startTencentMarketFixture();
  });
  afterEach(async () => {
    await fixture.close();
  });
  function tencent(library: MarketLibrary) {
    return library.tencent!;
  }
  it("lists the four system libraries with source, sync status and public work counts only", async () => {
    const response = await request(fixture, "/api/virtual-library-market", {
      headers: { cookie: await fixture.adminCookie() },
    });
    expect(response.status).toBe(200);
    const libraries = (await json<MarketList>(response)).libraries.filter((entry) => entry.source === "tencent");
    expect(libraries).toHaveLength(4);
    expect(libraries.map((entry) => tencent(entry).board)).toEqual(["hot", "search", "rising", "upcoming"]);
    const hot = libraries.find((entry) => entry.id === fixture.hotId)!;
    expect(hot.authorName).toBe("腾讯视频");
    expect(hot.owned).toBe(false);
    expect(hot.canSubscribe).toBe(true);
    expect(hot.itemCount).toBe(0);
    expect(hot.description).toContain("热播榜");
    expect(tencent(hot).workCount).toBe(4);
    expect(tencent(hot).syncState).toBe("ok");
    expect(tencent(hot).lastSuccessAt).not.toBeNull();
    expect(tencent(hot)).not.toHaveProperty("playableWorkCount");
  });

  it("shows only the current account's playable mappings and counts in details", async () => {
    const asAlice = await request(fixture, `/api/public/virtual-library-market/${fixture.hotId}/details`, {
      headers: { cookie: await fixture.aliceCookie() },
    });
    expect(asAlice.status).toBe(200);
    const alice = (await json<MarketLibraryDetails>(asAlice)).tencent as TencentSystemLibraryDetails;
    expect(alice.workCount).toBe(4);
    expect(alice.viewer).toEqual({
      scope: "account",
      available: true,
      reason: null,
      playableWorkCount: 3,
      playableEntryCount: 3,
    });
    expect(alice.works.map((work) => work.title)).toEqual(["动漫作品", "爱丽丝专属", "电影作品", "鲍勃专属"]);
    expect(alice.works[1]!.playback).toBe("playable");
    expect(alice.works[1]!.mappings[0]!.embyItemId).toBe("emby-alice-series");
    expect(alice.works[3]!.playback).toBe("unavailable");
    expect(alice.works[3]!.playbackReason).toBe("当前账号暂无可播放内容");
    expect(alice.works[3]!.mappings).toEqual([]);
    expect(alice.works[3]!.posterEmbyItemId ?? null).toBeNull();
    const raw = JSON.stringify(alice);
    expect(raw).not.toContain("emby-bob-series");
    const asBob = await request(fixture, `/api/public/virtual-library-market/${fixture.hotId}/details`, {
      headers: { cookie: await fixture.bobCookie() },
    });
    const bob = (await json<MarketLibraryDetails>(asBob)).tencent as TencentSystemLibraryDetails;
    expect(bob.viewer.playableWorkCount).toBe(1);
    expect(bob.viewer.playableEntryCount).toBe(1);
    expect(bob.works.find((work) => work.title === "鲍勃专属")!.playback).toBe("playable");
    expect(bob.works.find((work) => work.title === "爱丽丝专属")!.playback).toBe("unavailable");
    expect(JSON.stringify(bob)).not.toContain("emby-alice-series");
    // 两个账号的计数不同，缓存不串号。
    expect(alice.viewer.playableWorkCount).not.toBe(bob.viewer.playableWorkCount);
  });

  it("paginates and filters the complete Tencent list by category server-side", async () => {
    const cookie = await fixture.aliceCookie();
    const filtered = await request(
      fixture,
      `/api/public/virtual-library-market/${fixture.hotId}/details?category=tv&startIndex=0&limit=40`,
      { headers: { cookie } },
    );
    const tv = (await json<MarketLibraryDetails>(filtered)).tencent as TencentSystemLibraryDetails;
    expect(tv.total).toBe(2);
    expect(tv.works.every((work) => work.category === "tv")).toBe(true);
    const second = await request(
      fixture,
      `/api/public/virtual-library-market/${fixture.hotId}/details?startIndex=2&limit=2`,
      { headers: { cookie } },
    );
    const page = (await json<MarketLibraryDetails>(second)).tencent as TencentSystemLibraryDetails;
    expect(page.total).toBe(4);
    expect(page.works).toHaveLength(2);
    expect(page.works[0]!.title).toBe("电影作品");
    const rising = await request(fixture, `/api/public/virtual-library-market/${fixture.risingId}/details`, {
      headers: { cookie },
    });
    const risingDetails = (await json<MarketLibraryDetails>(rising)).tencent as TencentSystemLibraryDetails;
    const movie = risingDetails.categories.find((category) => category.category === "movie")!;
    expect(movie.supported).toBe(false);
    expect(movie.error).toBeNull();
    expect(risingDetails.total).toBe(0);
  });

  it("starts disabled for every account and appends an enabled library to the personal order", async () => {
    const cookie = await fixture.aliceCookie();
    const before = await json<MarketList>(
      await request(fixture, "/api/public/virtual-library-market", { headers: { cookie } }),
    );
    const listed = before.libraries.find((entry) => entry.id === fixture.hotId)!;
    expect(listed.enabled).toBe(false);
    const enable = await request(fixture, `/api/public/virtual-library-market/${fixture.hotId}/subscription`, {
      method: "PUT",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ enabled: true }),
    });
    expect(enable.status).toBe(200);
    const order = await json<OrderView>(
      await request(fixture, "/api/public/virtual-library-order", { headers: { cookie } }),
    );
    const item = order.items.find((entry) => entry.id === fixture.hotId)!;
    expect(item.kind).toBe("subscribed");
    expect(item.source).toBe("tencent");
    expect(order.order.at(-1)).toBe(fixture.hotId);
    const saved = await request(fixture, "/api/public/virtual-library-order", {
      method: "PUT",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ order: [fixture.hotId, "native-a"] }),
    });
    expect(saved.status).toBe(200);
    const persisted = await json<OrderView>(
      await request(fixture, "/api/public/virtual-library-order", { headers: { cookie } }),
    );
    expect(persisted.hasPersonalOrder).toBe(true);
    expect(persisted.order[0]).toBe(fixture.hotId);
    const after = await json<MarketList>(
      await request(fixture, "/api/public/virtual-library-market", { headers: { cookie } }),
    );
    expect(after.libraries.find((entry) => entry.id === fixture.hotId)!.enabled).toBe(true);
  });

  it("degrades explicitly when the viewer scope cannot be read instead of borrowing the server snapshot", async () => {
    const { writeSettings } = await import("../../settings/store");
    writeSettings(fixture.database.db, { "emby.baseUrl": "http://127.0.0.1:1" });
    const response = await request(fixture, `/api/public/virtual-library-market/${fixture.hotId}/details`, {
      headers: { cookie: await fixture.aliceCookie() },
    });
    expect(response.status).toBe(200);
    const details = (await json<MarketLibraryDetails>(response)).tencent as TencentSystemLibraryDetails;
    expect(details.viewer.available).toBe(false);
    expect(details.viewer.playableWorkCount).toBeNull();
    expect(details.viewer.playableEntryCount).toBeNull();
    expect(details.works.every((work) => work.mappings.length === 0)).toBe(true);
    expect(details.works[0]!.playback).toBe("pending");
    expect(details.works[0]!.playbackReason).toContain("暂时无法确认");
    expect(JSON.stringify(details)).not.toContain("emby-alice-series");
  });

  it("keeps the existing market behaviors for previews and rejects unknown ids", async () => {
    const cookie = await fixture.aliceCookie();
    const unknown = await request(fixture, "/api/public/virtual-library-market/tencent-missing/details", {
      headers: { cookie },
    });
    expect(unknown.status).toBe(404);
    const missingPoster = await request(
      fixture,
      `/api/public/virtual-library-market/${fixture.hotId}/items/emby-unknown/poster`,
      { headers: { cookie } },
    );
    expect(missingPoster.status).toBe(404);
    const ownPoster = await request(
      fixture,
      `/api/public/virtual-library-market/${fixture.hotId}/items/emby-bob-series/poster`,
      {
        headers: { cookie },
      },
    );
    expect(ownPoster.status).toBe(404);
    const visiblePoster = await request(
      fixture,
      `/api/public/virtual-library-market/${fixture.hotId}/items/emby-alice-series/poster`,
      { headers: { cookie } },
    );
    expect(visiblePoster.status).toBe(200);
    expect(visiblePoster.headers.get("content-type")).toContain("image/png");
  });
});
