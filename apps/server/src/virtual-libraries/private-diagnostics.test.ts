import { afterEach, describe, expect, it, vi } from "vitest";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { startBrowseTiming } from "./browse-timing";
import {
  createPrivateDiagnosticReporter,
  privateClient,
  privateDiagnosticMessage,
  privateDiscoveryRoute,
} from "./private-diagnostics";

afterEach(() => vi.useRealTimers());
describe("safe private-library diagnostics", () => {
  it.each(["SenPlayer", "Yamby", "Hills", "VidHub", "Emby Web"] as const)(
    "recognizes declared %s without returning headers",
    (client) => {
      const result = privateClient({
        "x-emby-authorization": `Emby Client="${client}", Token="private-secret", UserId="private-account"`,
      });
      expect(result).toBe(client);
      expect(privateDiagnosticMessage({ client: result, route: "login", reason: "recorded" })).not.toMatch(
        /private-secret|private-account/,
      );
    },
  );
  it("groups discovery failures while recording each login outcome", () => {
    vi.useFakeTimers();
    const report = vi.fn();
    const emit = createPrivateDiagnosticReporter(report);
    const entry = { client: "Hills" as const, route: "views" as const, reason: "login_proof_missing" };
    emit(entry);
    emit(entry);
    expect(report).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    emit(entry);
    emit({ ...entry, route: "login", reason: "recorded" });
    emit({ ...entry, route: "login", reason: "recorded" });
    expect(report).toHaveBeenCalledTimes(4);
  });
  it("does not emit paths or let logger errors affect the request", () => {
    expect(privateDiscoveryRoute(new URL("http://proxy/Users/private-id/Views?api_key=secret"))).toBe("views");
    expect(privateDiscoveryRoute(new URL("http://proxy/Videos/real-id/stream"))).toBeUndefined();
    const emit = createPrivateDiagnosticReporter(() => {
      throw new Error("logger unavailable");
    });
    expect(() => emit({ client: "other", route: "login", reason: "invalid_json" })).not.toThrow();
  });
  it("keeps slow and interrupted samples even after a fast response and never logs the URL", () => {
    vi.useFakeTimers();
    const report = vi.fn();
    const emit = createPrivateDiagnosticReporter(report);
    for (const delay of [20, 30, 1000, 1050, 3500, 3700]) {
      const response = new ServerResponse(new IncomingMessage(new Socket()));
      const timing = startBrowseTiming(
        response,
        new URL("http://proxy/Users/secret/Items/Resume?token=credential"),
        "SenPlayer",
        emit,
      )!;
      timing.phase("upstreamMs");
      vi.advanceTimersByTime(delay);
      if (delay !== 3700) {
        Object.defineProperty(response, "writableFinished", { value: true });
        response.emit("finish");
      }
      response.emit("close");
    }
    const events = report.mock.calls.map(([entry]) => entry);
    expect(events.map((entry) => entry.durationMs)).toEqual([20, 1000, 3500, 3700]);
    expect(events[3]).toMatchObject({
      route: "resume",
      reason: "browse_aborted",
      interruptedPhase: "upstreamMs",
      upstreamMs: 3700,
    });
    expect(events[3]).not.toHaveProperty("status");
    expect(privateDiagnosticMessage(events[3])).toContain("首页耗时");
    expect(JSON.stringify(events)).not.toMatch(/secret|credential/);
  });
});
