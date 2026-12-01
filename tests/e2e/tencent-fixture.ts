import { startEmbyFixture } from "./real-upstream";
import { chartFrame, chartTerminal, type Chart } from "../fixtures/tencent-ranks";

export const animeIds = ["mzc00200qatest1", "mzc00200qatest2", "mzc00200qatest3"];
const titles = ["联动动漫", "联动未入库动漫", "联动期待动漫"];

function introduction(id: string, title: string, feature = false) {
  return {
    type: "pc_introduction",
    children_list: {
      list: {
        cards: [
          {
            params: {
              "report.cid": id,
              title,
              type: "3",
              cover_year: "2026",
              episode_all: feature ? "1" : "12",
              ...(id === animeIds[2] ? { tag_text: "预告片" } : {}),
              cover_description: "仅用于隔离浏览器验收的动漫资料",
            },
          },
        ],
      },
    },
  };
}

export async function startTencentFixture(
  options: {
    multiSeason?: boolean;
    movie?: boolean;
    movieOnly?: boolean;
    movieMissing?: boolean;
    nativeRanks?: boolean;
  } = {},
) {
  const movieMode = Boolean(options.movie || options.movieOnly || options.movieMissing);
  const movieExclusive = Boolean(options.movieOnly || options.movieMissing);
  let failed = false;
  let dropped = false;
  const nativeRanks: Record<Chart, string[]> = {
    hot: animeIds.slice(0, 2),
    rising: animeIds.slice(0, 2),
    upcoming: [animeIds[0]!, animeIds[2]!],
  };
  const failedRanks = new Set<Chart>();
  const titleFor = (id: string) =>
    movieMode && id === animeIds[0] ? "联动动漫电影" : (titles[animeIds.indexOf(id)] ?? "未知");
  const fixture = await startEmbyFixture({
    handle(request, response, url, path) {
      const send = (body: unknown) =>
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (path.startsWith("/tencent/")) {
        if (options.nativeRanks && path.endsWith("HotListHttp/GetHotListHttp")) {
          let raw = "";
          request.on("data", (chunk: Buffer) => {
            raw += chunk;
          });
          request.on("end", () => {
            const payload = JSON.parse(raw);
            const params = new URLSearchParams(payload.filterValue);
            const sub = params.get("rankSub");
            if (
              request.method !== "POST" ||
              payload.type !== 3 ||
              !Number.isInteger(payload.hotPageNum) ||
              payload.hotPageNum < 0 ||
              payload.hotPageSize !== 30 ||
              (sub &&
                (params.get("rankMain") !== "fixture-anime" || !["hot-v1", "rising-v1", "upcoming-v1"].includes(sub)))
            ) {
              response.writeHead(400).end();
              return;
            }
            const board = (sub?.split("-")[0] ?? "hot") as Chart;
            if (failed || (sub && failedRanks.has(board))) {
              response.writeHead(503).end();
              return;
            }
            const ids = nativeRanks[board];
            const page = Number(payload.hotPageNum);
            const size = Number(payload.hotPageSize);
            if (page > 0 && page * size >= ids.length) {
              send(chartTerminal());
              return;
            }
            const frame = chartFrame(board, page, size, ids.length);
            frame.data.hotRank.itemList = ids.slice(page * size, (page + 1) * size).map((id) => ({
              doc: { dataType: 2, id, hotNum: "123" },
              videoInfo: { videoType: 3, siteENName: "qq", title: titleFor(id), year: 2026, imgUrl: "" },
            }));
            send(frame);
          });
          return true;
        }
        if (failed) {
          response.writeHead(503).end();
          return true;
        }
        if (path.endsWith("getSearchHotListHttp")) {
          const ids = dropped ? animeIds.slice(0, 1) : animeIds;
          send({
            data: {
              ErrCode: 0,
              Results: [
                {
                  ChannelID: "3",
                  ChannelName: "动漫",
                  Result: {
                    TotalNum: ids.length,
                    ListInfo: ids.map((id) => ({ ID: id, Query: titleFor(id), VideoType: "3" })),
                  },
                },
              ],
            },
          });
        } else if (path.includes("PageService/getPage")) {
          let raw = "";
          request.on("data", (chunk: Buffer) => {
            raw += chunk;
          });
          request.on("end", () => {
            const id = JSON.parse(raw).page_params.cid as string;
            const title = titleFor(id);
            const isFeature = movieMode && id === animeIds[0];
            const cards: unknown[] = [introduction(id, title, isFeature)];
            if (id === animeIds[2]) cards.push({ type: "pc_detail_attent_banner" });
            else if (isFeature)
              cards.push({
                type: "pc_web_episode_list",
                params: { is_all_data: "true", has_next: "false", tabs: "", sub_title: "全1集" },
                children_list: {
                  list: {
                    cards: [
                      {
                        type: "pc_web_episode_list",
                        params: {
                          cid: id,
                          vid: "qafeature01",
                          title,
                          is_trailer: "0",
                          duration: "5400",
                          uni_imgtag: JSON.stringify({ vip: { text: "SVIP" } }),
                        },
                      },
                    ],
                  },
                },
              });
            else
              cards.push({
                type: "pc_web_episode_list",
                params: { is_all_data: "true", has_next: "false", tabs: "[]" },
                children_list: {
                  list: {
                    cards: [1, 2, 3, 4].map((number) => ({
                      type: "pc_web_episode_list",
                      params: {
                        cid: id,
                        vid: `qavideo${id.slice(-1)}${String(number).padStart(3, "0")}`,
                        title: String(number),
                        play_title: `第${number}集`,
                        is_trailer: "0",
                        duration: "1200",
                        uni_imgtag: JSON.stringify({ vip: { text: number === 3 ? "超前点映" : "VIP" } }),
                      },
                    })),
                  },
                },
              });
            send({ ret: 0, data: { CardList: cards } });
          });
        } else response.writeHead(404).end();
        return true;
      }
      if (path === "/Library/VirtualFolders") {
        send([
          ...(!movieExclusive
            ? [{ ItemId: "fixture-anime", Name: "隔离动漫库", CollectionType: "tvshows", Locations: [] }]
            : []),
          ...(movieMode
            ? [{ ItemId: "fixture-anime-films", Name: "隔离动漫电影库", CollectionType: "movies", Locations: [] }]
            : []),
        ]);
        return true;
      }
      if (path === "/Items") {
        const parent = url.searchParams.get("ParentId");
        if (parent === "fixture-anime")
          send({
            Items: [
              {
                Id: "fixture-anime-series",
                Name: titleFor(animeIds[0]),
                Type: "Series",
                ProductionYear: 2026,
                ProviderIds: {},
                ImageTags: {},
                Genres: ["动画"],
              },
            ],
            TotalRecordCount: 1,
          });
        else if (movieMode && parent === "fixture-anime-films")
          send({
            Items: [
              {
                Id: "fixture-anime-film",
                Name: options.movieMissing ? "其他无关动漫电影" : titleFor(animeIds[0]),
                Type: "Movie",
                ProductionYear: 2026,
                ProviderIds: {},
                ImageTags: {},
                Genres: ["动画"],
              },
            ],
            TotalRecordCount: 1,
          });
        else if (parent === "fixture-anime-series")
          send({
            Items: [
              ...[1, 2, 4].map((n) => ({
                Id: `fixture-ep-${n}`,
                Type: "Episode",
                IndexNumber: n,
                ParentIndexNumber: 1,
                Name: `第${n}集`,
              })),
              ...(options.multiSeason
                ? [1, 2].map((n) => ({
                    Id: `fixture-s2-ep-${n}`,
                    Type: "Episode",
                    IndexNumber: n,
                    ParentIndexNumber: 2,
                    Name: `第二季第${n}集`,
                  }))
                : []),
            ],
            TotalRecordCount: options.multiSeason ? 5 : 3,
          });
        else send({ Items: [], TotalRecordCount: 0 });
        return true;
      }
      return false;
    },
  });
  return Object.assign(fixture, {
    failTencent(value: boolean) {
      failed = value;
    },
    dropTitles(value: boolean) {
      dropped = value;
    },
    setNativeRank(board: Chart, ids: string[]) {
      nativeRanks[board] = [...ids];
    },
    failNativeRank(board: Chart, value: boolean) {
      if (value) failedRanks.add(board);
      else failedRanks.delete(board);
    },
  });
}
