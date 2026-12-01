import type { AppDatabase } from "@emby-task-center/database/client";
import type { EmbyClient } from "../integrations/emby-client";
import { isDevelopmentMode } from "../settings/development-mode";
import { readAccountMode } from "./account-mode";

const writes = new Set<PropertyKey>([
  "createUser",
  "setUserPassword",
  "updateUserPolicy",
  "deleteUser",
  "endSession",
  "stopPlayback",
  "removeDevice",
  "refreshLibrary",
]);

/** Only automatic callers use this wrapper; explicit administrator operations keep their own client. */
export function automaticEmby(database: AppDatabase, emby: EmbyClient): EmbyClient {
  const revision = readAccountMode(database).revision;
  function checkMode() {
    const state = readAccountMode(database);
    if (state.mode === "user" || state.revision !== revision) throw new Error("member_mode_required");
    if (isDevelopmentMode(database)) throw new Error("development_mode_enabled");
  }
  return new Proxy(emby, {
    get(target, key) {
      const value = Reflect.get(target, key);
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        checkMode();
        const result = Reflect.apply(value, target, args);
        if (!writes.has(key) && result instanceof Promise) {
          return result.then((reply: unknown) => {
            checkMode();
            return reply;
          });
        }
        return result;
      };
    },
  });
}
