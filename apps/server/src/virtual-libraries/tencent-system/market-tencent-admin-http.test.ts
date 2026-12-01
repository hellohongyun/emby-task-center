import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { submissionUsers, virtualLibrarySubscriptions } from "@emby-task-center/database/schema";
import type { MarketLibrary } from "@emby-task-center/contracts/virtual-library-market";
import type { TencentSystemLibraryAdminCatalog } from "@emby-task-center/contracts/tencent-system-library";
import { createVirtualLibraryMarketService } from "../market-service";
import { startTencentMarketFixture, fixturePng, request, json, type TencentHttpFixture } from "./market-http-support";

interface MarketList {
  libraries: MarketLibrary[];
}

describe("tencent ranking system library administration and revocation", () => {
  let fixture: TencentHttpFixture;
  beforeEach(async () => {
    fixture = await startTencentMarketFixture();
  });
  afterEach(async () => {
    await fixture.close();
  });
  async function admin(path: string, init: RequestInit = {}) {
    const cookie = await fixture.adminCookie();
    const headers = new Headers(init.headers);
    headers.set("cookie", cookie);
    return request(fixture, path, { ...init, headers });
  }
  it("manages name, description, publication state and poster without touching members", async () => {
    const catalog = await json<TencentSystemLibraryAdminCatalog>(await admin("/api/virtual-library-market/tencent"));
    expect(catalog.libraries).toHaveLength(4);
    const hot = catalog.libraries.find((library) => library.id === fixture.hotId)!;
    expect(hot.published).toBe(true);
    expect(hot.summary.workCount).toBe(4);
    const updated = await admin(`/api/virtual-library-market/tencent/${fixture.hotId}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "我的热播榜", description: "管理员简介", published: true }),
    });
    expect(updated.status).toBe(200);
    const body = await json<{ library: { name: string; description: string } }>(updated);
    expect(body.library.name).toBe("我的热播榜");
    expect(body.library.description).toBe("管理员简介");
    const poster = await admin(`/api/virtual-library-market/tencent/${fixture.hotId}/poster`, {
      method: "PUT",
      headers: { "content-type": "image/png" },
      body: new Uint8Array(fixturePng),
    });
    expect(poster.status).toBe(200);
    const image = await admin(`/api/virtual-library-market/tencent/${fixture.hotId}/poster`);
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toContain("image/png");
    const after = await json<TencentSystemLibraryAdminCatalog>(await admin("/api/virtual-library-market/tencent"));
    expect(after.libraries.find((library) => library.id === fixture.hotId)!.summary.workCount).toBe(4);
  });

  it("rejects hand-picked member writes against system libraries on the server", async () => {
    const attempts = [
      admin(`/api/virtual-libraries/${fixture.hotId}/items`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ itemIds: ["native-a"] }),
      }),
      admin(`/api/virtual-libraries/${fixture.hotId}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "改成员库" }),
      }),
      admin(`/api/virtual-libraries/${fixture.hotId}/items/native-a`, { method: "DELETE" }),
      admin(`/api/virtual-libraries/${fixture.hotId}`, { method: "DELETE" }),
    ];
    for (const response of await Promise.all(attempts)) expect(response.status).toBe(404);
    const list = await json<{ libraries: Array<{ id: string }> }>(await admin("/api/virtual-libraries"));
    expect(list.libraries.map((library) => library.id)).not.toContain(fixture.hotId);
  });

  it("revokes player and preview access on unpublish and requires manual re-enable after republish", async () => {
    const alice = await fixture.aliceCookie();
    await request(fixture, `/api/public/virtual-library-market/${fixture.hotId}/subscription`, {
      method: "PUT",
      headers: { cookie: alice, "content-type": "application/json" },
      body: JSON.stringify({ enabled: true }),
    });
    expect(
      (
        await request(fixture, `/api/public/virtual-library-market/${fixture.hotId}/details`, {
          headers: { cookie: alice },
        })
      ).status,
    ).toBe(200);
    await admin(`/api/virtual-library-market/tencent/${fixture.hotId}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ published: false }),
    });
    expect(
      (
        await request(fixture, `/api/public/virtual-library-market/${fixture.hotId}/details`, {
          headers: { cookie: alice },
        })
      ).status,
    ).toBe(404);
    const hiddenPoster = await request(fixture, `/api/public/virtual-library-market/${fixture.hotId}/poster`, {
      headers: { cookie: alice },
    });
    expect(hiddenPoster.status).toBe(404);
    const listed = await json<MarketList>(
      await request(fixture, "/api/public/virtual-library-market", { headers: { cookie: alice } }),
    );
    expect(listed.libraries.map((library) => library.id)).not.toContain(fixture.hotId);
    const unavailableDefaults = await admin("/api/virtual-library-market/defaults", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ libraryIds: [fixture.hotId] }),
    });
    expect(unavailableDefaults.status).toBe(400);
    await admin(`/api/virtual-library-market/tencent/${fixture.hotId}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ published: true }),
    });
    const republished = await json<MarketList>(
      await request(fixture, "/api/public/virtual-library-market", { headers: { cookie: alice } }),
    );
    expect(republished.libraries.find((library) => library.id === fixture.hotId)!.enabled).toBe(false);
    expect(
      (
        await request(fixture, `/api/public/virtual-library-market/${fixture.hotId}/details`, {
          headers: { cookie: alice },
        })
      ).status,
    ).toBe(200);
  });

  it("accepts system libraries in the new-member default list and initializes them once", async () => {
    const patched = await admin("/api/virtual-library-market/defaults", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ libraryIds: [fixture.hotId] }),
    });
    expect(patched.status).toBe(200);
    const market = createVirtualLibraryMarketService(fixture.database.db);
    expect(market.readDefaults().libraryIds).toEqual([fixture.hotId]);
    const now = new Date().toISOString();
    const member = fixture.database.db
      .insert(submissionUsers)
      .values({ email: "new@test.example", embyUserId: "new-user", createdAt: now, updatedAt: now })
      .returning()
      .get();
    market.initializeMember(member.id);
    expect(fixture.database.db.select().from(virtualLibrarySubscriptions).all()).toHaveLength(1);
    const subscriber = `member:${member.id}`;
    expect(market.isEnabled(subscriber, fixture.hotId)).toBe(true);
    market.initializeMember(member.id);
    market.subscribe(subscriber, fixture.hotId, false);
    market.initializeMember(member.id);
    expect(market.isEnabled(subscriber, fixture.hotId)).toBe(false);
  });

  it("exposes a coalesced manual refresh that rebuilds from the current Tencent data", async () => {
    const first = await admin("/api/virtual-library-market/tencent/refresh", { method: "POST" });
    expect(first.status).toBe(202);
    const firstBody = await json<TencentSystemLibraryAdminCatalog>(first);
    expect(firstBody.libraries).toHaveLength(4);
    const second = await admin("/api/virtual-library-market/tencent/refresh", { method: "POST" });
    expect(second.status).toBe(202);
    const catalog = await json<TencentSystemLibraryAdminCatalog>(await admin("/api/virtual-library-market/tencent"));
    expect(catalog.lastError).toBeNull();
    expect(catalog.lastBuildAt).not.toBeNull();
    expect(catalog.libraries.find((library) => library.id === fixture.hotId)!.summary.workCount).toBe(4);
  });
});
