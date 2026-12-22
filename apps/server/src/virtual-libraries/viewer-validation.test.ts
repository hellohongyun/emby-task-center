import { createServer, IncomingMessage, ServerResponse, type Server } from "node:http";
import { Socket, type AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createViewerValidation } from "./viewer-validation";
import { result } from "./query-helpers";

describe("simultaneous homepage credential checks", () => {
  let server: Server;
  let upstream: string;
  let reads: string[];
  let status: number;
  let validate: ReturnType<typeof createViewerValidation>;
  const joined = vi.fn();
  const report = vi.fn();
  const check = (path: string, token = "first", signal = new AbortController().signal, address = upstream) => {
    const request = new IncomingMessage(new Socket());
    request.url = path;
    request.headers = { host: "fixture", "x-emby-token": token };
    return validate(
      { upstream: address, request, response: new ServerResponse(request), signal },
      new URL(path, "http://fixture"),
      "viewer",
      report,
      joined,
    );
  };
  beforeEach(async () => {
    validate = createViewerValidation();
    reads = [];
    joined.mockClear();
    report.mockClear();
    status = 200;
    server = createServer((req, res) => {
      const token = String(req.headers["x-emby-token"]);
      reads.push(token);
      res.writeHead(status).end(JSON.stringify({ Id: "viewer", Configuration: { MyMediaExcludes: [token] } }));
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    upstream = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("shares one probe across a burst, rejects conflicting claims independently, and rechecks after completion", async () => {
    const views = check("/Users/viewer/Views");
    const latest = Array.from({ length: 23 }, (_, i) => check(`/Users/viewer/Items/Latest?ParentId=${i}`));
    const mismatch = check("/Users/other/Views");
    const [viewer, rejected, ...others] = await Promise.all([views, mismatch, ...latest]);
    expect(others.every((response) => response.id === "viewer")).toBe(true);
    expect(joined).toHaveBeenCalledTimes(24);
    expect(reads).toEqual(["first"]);
    expect(viewer.id).toBe("viewer");
    expect(rejected.id).toBeUndefined();
    expect(report).toHaveBeenCalledWith("user_claim_mismatch");
    const query = vi.fn(async () => result({}));
    const profile = new URL("http://fixture/Users/viewer");
    expect((await viewer.withPreferences(query, vi.fn())(profile)).body).toEqual({
      Configuration: { MyMediaExcludes: ["first"] },
    });
    expect(query).not.toHaveBeenCalled();
    await rejected.withPreferences(query, vi.fn())(profile);
    await viewer.withPreferences(query, vi.fn())(new URL("http://fixture/Users/other"));
    expect(query).toHaveBeenCalledTimes(2);
    status = 401;
    expect((await check("/Users/viewer/Views")).id).toBeUndefined();
    status = 200;
    expect((await check("/Users/viewer/Views")).id).toBe("viewer");
    expect(reads).toHaveLength(3);
  });

  it("keeps later arrivals off an old validation deadline", async () => {
    const now = vi.spyOn(performance, "now");
    try {
      now.mockReturnValue(0);
      const views = check("/Users/viewer/Views");
      now.mockReturnValue(2900);
      const latest = check("/Users/viewer/Items/Latest");
      await Promise.all([views, latest]);
      expect(reads).toHaveLength(2);
    } finally {
      now.mockRestore();
    }
  });

  it("separates credential, prefix, and upstream contexts", async () => {
    const path = "/Users/viewer/Views";
    await Promise.all([
      check(path),
      check(path, "second"),
      check("/emby" + path),
      check(path, "first", undefined, upstream + "/alt"),
      check(path + "?api_key=first"),
    ]);
    expect(joined).not.toHaveBeenCalled();
    expect(reads).toHaveLength(5);
  });

  it("keeps a live waiter's probe, and detaches a fully canceled probe before retry", async () => {
    const path = "/Users/viewer/Views";
    const owner = new AbortController();
    const first = check(path, "first", owner.signal);
    const second = check(path);
    owner.abort();
    expect((await first).id).toBeUndefined();
    expect((await second).id).toBe("viewer");
    expect(reads).toEqual(["first"]);
    const solo = new AbortController();
    const canceled = check(path, "first", solo.signal);
    solo.abort();
    const retry = check(path);
    expect((await canceled).id).toBeUndefined();
    expect((await retry).id).toBe("viewer");
    expect(joined).toHaveBeenCalledTimes(1);
  });
});
