import type { ServerResponse } from "node:http";
import type { PrivateClient, PrivateDiagnostic, PrivateDiagnosticReporter } from "./private-diagnostics";
import { privateDiscoveryRoute } from "./private-diagnostics";
import type { DiscoveryResultDiagnostic } from "./discovery-diagnostics";
import { integerParameter } from "./query-helpers";

type Phase = "validationMs" | "mappingMs" | "upstreamMs" | "forwardMs";

function browseRoute(url: URL): PrivateDiagnostic["route"] | undefined {
  const path = url.pathname;
  if (/^\/Users\/[^/]+\/Sections\/[^/]+\/Items\/?$/i.test(path)) return "section";
  if (/^\/(?:Users\/[^/]+\/)?Items\/Latest\/?$/i.test(path)) return "latest";
  if (/^\/(?:Users\/[^/]+\/)?Items\/Resume\/?$/i.test(path)) return "resume";
  if (/^\/Shows\/NextUp\/?$/i.test(path)) return "nextup";
  return privateDiscoveryRoute(url);
}

/** Track the current phase even when the client disconnects before an awaited operation settles. */
export function startBrowseTiming(
  response: ServerResponse,
  url: URL,
  client: PrivateClient,
  report?: PrivateDiagnosticReporter,
) {
  const route = report && browseRoute(url);
  if (!route || !report) return;
  const start = performance.now();
  const elapsed = { validationMs: 0, mappingMs: 0, upstreamMs: 0, forwardMs: 0 };
  const stats = {
    scope: "other" as PrivateDiagnostic["scope"],
    validationShared: false,
    preferencesReused: false,
    upstreamReads: 0,
    mappingReads: 0,
    mappingIdentityReads: 0,
    preview: false,
    mappingBudgetExpired: false,
    discovery: undefined as DiscoveryResultDiagnostic | undefined,
  };
  let active: Phase | undefined;
  let since = start;
  function phase(next?: Phase) {
    const now = performance.now();
    if (active) elapsed[active] += now - since;
    active = next;
    since = now;
  }
  let done = false;
  function finish() {
    if (done) return;
    done = true;
    const interruptedPhase = active;
    phase();
    const duration = since - start;
    const discovery = stats.discovery;
    const completed = response.writableFinished;
    const entry = {
      client,
      route: route!,
      reason: completed ? "browse_finished" : "browse_aborted",
      ...(completed ? { status: response.statusCode } : { interruptedPhase: interruptedPhase ?? "other" }),
      scope: stats.scope,
      ...(route === "items" && {
        firstPage: integerParameter(url, "StartIndex", 0) === 0,
        pageSize: Math.min(501, integerParameter(url, "Limit", 0)),
      }),
      durationMs: Math.round(duration),
      validationMs: Math.round(elapsed.validationMs),
      validationShared: stats.validationShared,
      preferencesReused: stats.preferencesReused,
      mappingMs: Math.round(elapsed.mappingMs),
      mappingReads: stats.mappingReads,
      mappingIdentityReads: stats.mappingIdentityReads,
      preview: stats.preview,
      mappingBudgetExpired: stats.mappingBudgetExpired,
      upstreamMs: Math.round(elapsed.upstreamMs),
      upstreamReads: stats.upstreamReads,
      forwardMs: Math.round(elapsed.forwardMs),
      otherMs: Math.round(Math.max(0, duration - Object.values(elapsed).reduce((sum, value) => sum + value, 0))),
      ...(discovery && {
        accountType: discovery.accountType,
        itemCount: discovery.itemCount,
        localLibraryCount: discovery.localLibraryCount,
        externalLibraryCount: discovery.externalLibraryCount,
      }),
    };
    try {
      report?.(entry);
    } catch {
      // An unavailable diagnostics sink must not affect the client.
    }
  }
  response.once("finish", finish);
  response.once("close", finish);
  return { stats, phase };
}
