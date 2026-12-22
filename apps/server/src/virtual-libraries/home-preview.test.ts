import { afterEach, expect, it, vi } from "vitest";
import { createHomePreviews } from "./home-preview";
import { privateTokenKey } from "./private-token-identity";

afterEach(() => vi.useRealTimers());
const page = (extra = "") => new URL("http://proxy/Users/u/Items?ParentId=lib&Limit=20" + extra);

it("scopes first-page hints by credentials, source and library and expires them", () => {
  vi.useFakeTimers();
  const previews = createHomePreviews();
  const key = (token: string, upstream = "local") => privateTokenKey(upstream, page(), { "x-emby-token": token })!;
  expect(previews.take(key("one"), page(), "lib")).toBe(false);
  previews.opened(key("one"));
  expect(previews.take(key("two"), page(), "lib")).toBe(false);
  expect(previews.take(key("one", "other"), page(), "lib")).toBe(false);
  expect(previews.take(key("one"), page(), "lib")).toBe(true);
  expect(previews.take(key("one"), page(), "lib")).toBe(false);
  expect(previews.take(key("one"), page(), "another")).toBe(true);
  previews.opened(key("one"));
  vi.advanceTimersByTime(30001);
  expect(previews.take(key("one"), page(), "lib")).toBe(false);
});

it("keeps ordinary searches, playback-related lists, pagination and full reads out of the preview path", () => {
  const previews = createHomePreviews();
  previews.opened("one");
  for (const extra of ["&StartIndex=10", "&SearchTerm=x", "&Ids=y", "&AnyProviderIdEquals=Tmdb.1"]) {
    expect(previews.take("one", page(extra), "lib")).toBe(false);
  }
  for (const path of [
    "Items",
    "Items?Limit=100",
    "Items/Resume?Limit=20",
    "Items/Latest?Limit=20",
    "Items/lib?Limit=1",
  ]) {
    expect(previews.take("one", new URL("http://proxy/" + path), "lib")).toBe(false);
  }
  expect(previews.take("one", page(), "lib")).toBe(true);
});
