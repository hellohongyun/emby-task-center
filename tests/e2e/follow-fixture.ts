import BetterSqlite3 from "better-sqlite3";
import { DEFAULT_LIBRARY_POSTER_PNG_BASE64 } from "@emby-task-center/contracts/library-poster-png";
import { startEmbyFixture } from "./real-upstream";

export const followedId = 901234;
export const followedTitle = "孤星纪事";
const upcoming = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
const catalog = [["启航", "回声"], ["归来", "岔路", "重逢", "联络", "未公布日期的分集"], ["启示"], []];
const embyPoster = Buffer.from(DEFAULT_LIBRARY_POSTER_PNG_BASE64, "base64");
const past = (season: number, episode: number) => `2025-0${season}-${String(episode).padStart(2, "0")}`;
const firstDate = (season: number) => (season === 3 ? upcoming : past(season, 1));
const initialSeries = [1, 2].map((season) => ({
  Id: `follow-series-${season}`,
  Name: season === 1 ? followedTitle : `${followedTitle} 第二季`,
  OriginalTitle: followedTitle,
  Type: "Series",
  ProductionYear: 2025,
  Path: `/private-catalog/${followedTitle} {tmdb-${followedId}}/Season 0${season}`,
  ImageTags: {},
}));

export function seedFollowSettings(databasePath: string) {
  const db = new BetterSqlite3(databasePath, { fileMustExist: true });
  try {
    db.prepare("INSERT INTO app_settings (key, value, is_secret, updated_at) VALUES (?, ?, 1, ?)").run(
      "tmdb.token",
      JSON.stringify("local-follow-fixture"),
      new Date().toISOString(),
    );
  } finally {
    db.close();
  }
}

export async function startFollowFixture() {
  let recovered = false;
  let premiered = false;
  const server = await startEmbyFixture({
    handle(request, response, url, path) {
      if (request.method !== "GET") return false;
      if (path === "/Items/follow-series-1/Images/Primary") {
        response.writeHead(404).end();
        return true;
      }
      if (path === "/Items/follow-series-2/Images/Primary") {
        response.writeHead(200, { "content-type": "image/png" }).end(embyPoster);
        return true;
      }
      const send = (value: unknown) => {
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(value));
        return true;
      };
      if (path === `/tmdb/3/tv/${followedId}`) {
        return send({
          id: followedId,
          name: followedTitle,
          original_name: followedTitle,
          overview: "本地分季回归夹具。",
          poster_path: "/unused-tmdb-artwork.jpg",
          first_air_date: firstDate(1),
          status: "Returning Series",
          seasons: catalog.map((entries, index) => ({
            season_number: index + 1,
            name: `第 ${index + 1} 季`,
            episode_count: entries.length,
            air_date: !entries.length ? null : index === 2 && premiered ? past(3, 1) : firstDate(index + 1),
          })),
        });
      }
      if (path.startsWith(`/tmdb/3/tv/${followedId}/season/`)) {
        const season = Number(path.split("/").at(-1));
        const episodes = catalog[season - 1];
        if (!episodes) return false;
        return send({
          season_number: season,
          episodes: episodes.map((name, index) => ({
            season_number: season,
            episode_number: index + 1,
            name,
            air_date:
              (season === 1 && index === 1) || (season === 2 && index === 4)
                ? null
                : (season === 3 && !premiered) || (season === 2 && index === 3)
                  ? upcoming
                  : past(season, index + 1),
          })),
        });
      }
      if (path !== "/Items") return false;
      const parent = initialSeries.find((item) => item.Id === url.searchParams.get("ParentId"));
      if (parent) {
        const season = Number(parent.Id.at(-1));
        const available = season === 1 ? [1, 2] : recovered ? [1, 2, 3] : [1, 3];
        return send({
          Items: available.map((number) => ({
            Id: `${parent.Id}-${number}`,
            Name: catalog[season - 1]![number - 1],
            Type: "Episode",
            SeriesId: parent.Id,
            ParentIndexNumber: 1,
            IndexNumber: number,
            PremiereDate: past(season, number),
            Path: `${parent.Path}/${followedTitle}.E${number}.strm`,
          })),
          TotalRecordCount: available.length,
        });
      }
      const ids = url.searchParams.get("Ids")?.split(",") ?? [];
      const items = initialSeries.filter(({ Id }) => ids.includes(Id));
      return items.length ? send({ Items: items, TotalRecordCount: items.length }) : false;
    },
  });
  return {
    ...server,
    recover: () => {
      recovered = true;
    },
    premiere: () => {
      premiered = true;
    },
  };
}
