import { startEmbyFixture } from "./real-upstream";
import { chartFrame, chartTerminal, type Chart } from "../fixtures/tencent-ranks";
import {
  tencentCategories,
  tencentCategoryLabels,
  type TencentCategory,
} from "@emby-task-center/contracts/tencent-anime";
const types: Record<TencentCategory, number> = { anime: 3, tv: 2, movie: 1, variety: 10, documentary: 9 };
const ids = Object.fromEntries(
  tencentCategories.map((category, index) => [category, `mzc00200qacat${index}`]),
) as Record<TencentCategory, string>;
const title = (category: TencentCategory) => `五类${tencentCategoryLabels[category]}测试`;
const supported = (category: TencentCategory, board: string) =>
  category === "movie" ? board !== "rising" : category === "documentary" ? board === "hot" : true;
export async function startTencentCategoryFixture() {
  let missingVarietyLower = false;
  const fixture = await startEmbyFixture({
    handle(request, response, url, path) {
      const send = (body: unknown) =>
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (path.startsWith("/tencent/")) {
        let raw = "";
        request.on("data", (chunk: Buffer) => {
          raw += chunk;
        });
        request.on("end", () => {
          const body = raw ? JSON.parse(raw) : {};
          if (path.endsWith("HotListHttp/GetHotListHttp")) {
            const params = new URLSearchParams(body.filterValue);
            const category = (params.get("rankMain")?.replace("fixture-", "") ?? "anime") as TencentCategory;
            const board = (params.get("rankSub")?.split("-")[0] ?? "hot") as Chart;
            if (body.hotPageNum > 0) {
              send(chartTerminal());
              return;
            }
            const frame = chartFrame(board, 0, 30, 1, { main: `fixture-${category}` });
            frame.data.hotRank.filters.firstLine.filterValue = tencentCategories.map((key) => ({
              name: tencentCategoryLabels[key],
              paramVal: `fixture-${key}`,
            }));
            frame.data.hotRank.filters.secondLine.filterValue =
              frame.data.hotRank.filters.secondLine.filterValue.filter((entry) =>
                supported(category, entry.paramVal.split("-")[0]!),
              );
            frame.data.hotRank.itemList = [
              {
                doc: { id: ids[category], dataType: 2, hotNum: "123" },
                videoInfo: {
                  videoType: types[category],
                  siteENName: "qq",
                  title: title(category),
                  year: 2026,
                  imgUrl: "",
                },
              },
            ];
            send(frame);
            return;
          }
          if (path.endsWith("getSearchHotListHttp")) {
            send({
              data: {
                ErrCode: 0,
                Results: tencentCategories.map((category) => ({
                  ChannelID: String(types[category]),
                  ChannelName: tencentCategoryLabels[category],
                  Result: {
                    TotalNum: 1,
                    ListInfo: [{ ID: ids[category], Query: title(category), VideoType: String(types[category]) }],
                  },
                })),
              },
            });
            return;
          }
          const id = body.page_params?.cid;
          const category = tencentCategories.find((key) => ids[key] === id)!;
          if (!category) {
            response.writeHead(404).end();
            return;
          }
          const item = (number: number, part?: "上" | "下") => ({
            type: "pc_web_episode_list",
            params: {
              cid: id,
              vid: `qacatvid${tencentCategories.indexOf(category)}ep${number}${part === "上" ? "u" : part === "下" ? "d" : "n"}`,
              title:
                category === "variety"
                  ? `第${number}期${part ?? ""}`
                  : category === "documentary"
                    ? `第${number}集`
                    : String(number),
              c_title_output: String(number),
              play_title: category === "variety" ? `第${number}期正片` : `第${number}集`,
              video_subtitle: `独立故事${number}`,
              is_trailer: "0",
              duration: part ? "710" : "1420",
              uni_imgtag: JSON.stringify({ vip: { text: number === 2 ? "超前点映" : "VIP" } }),
            },
          });
          const cards: unknown[] =
            category === "movie"
              ? [
                  {
                    type: "pc_web_episode_list",
                    params: {
                      cid: id,
                      vid: "qacatmoviepositive",
                      title: "正片",
                      play_title: title(category),
                      is_trailer: "0",
                      duration: "5400",
                    },
                  },
                ]
              : category === "variety"
                ? [
                    item(1, "上"),
                    item(1, "下"),
                    item(2),
                    ...["第1期加更", "第1期纯享"].map((name, index) => ({
                      type: "pc_web_episode_list",
                      params: {
                        cid: id,
                        vid: `qacatvarietyextra${index}`,
                        title: name,
                        play_title: name,
                        is_trailer: "0",
                        duration: "900",
                      },
                    })),
                  ]
                : [item(1), item(2)];
          send({
            ret: 0,
            data: {
              CardList: [
                {
                  type: "pc_introduction",
                  children_list: {
                    list: {
                      cards: [
                        {
                          params: {
                            "report.cid": id,
                            title: title(category),
                            type: String(types[category]),
                            year: "2026",
                            cover_year: "2026",
                            episode_all: category === "movie" ? "1" : "12",
                            cover_description: "五类隔离验收资料",
                          },
                        },
                      ],
                    },
                  },
                },
                {
                  type: "pc_web_episode_list",
                  params: { is_all_data: "true", has_next: "false", tabs: "[]" },
                  children_list: { list: { cards } },
                },
              ],
            },
          });
        });
        return true;
      }
      if (path === "/Library/VirtualFolders") {
        send(
          tencentCategories.map((category) => ({
            ItemId: `cat-${category}`,
            Name: `隔离${tencentCategoryLabels[category]}库`,
            CollectionType: category === "movie" ? "movies" : "tvshows",
            Locations: [],
          })),
        );
        return true;
      }
      if (path === "/Items") {
        const parent = url.searchParams.get("ParentId");
        const category = tencentCategories.find((key) => parent === `cat-${key}`);
        const series = tencentCategories.find((key) => parent === `series-${key}`);
        if (category) {
          send({
            Items: [
              {
                Id: `series-${category}`,
                Name: title(category),
                Type: category === "movie" ? "Movie" : "Series",
                ProductionYear: 2026,
                Genres: [category === "anime" ? "动画" : category === "variety" ? "综艺" : "剧情"],
                ImageTags: {},
                ProviderIds: {},
              },
            ],
            TotalRecordCount: 1,
          });
        } else if (series === "variety") {
          const episodes = [10, 11, 12]
            .filter((number) => !(missingVarietyLower && number === 11))
            .map((number) => ({
              Id: `cat-variety-physical-${number}`,
              SeriesId: "series-variety",
              Type: "Episode",
              Name: number === 10 ? "第1期上：出发" : number === 11 ? "第1期下：归来" : "第2期正片",
              IndexNumber: number,
              ParentIndexNumber: 2026,
              PremiereDate: "2026-01-01T00:00:00Z",
              RunTimeTicks: (number === 12 ? 1420 : 710) * 10_000_000,
            }));
          send({ Items: episodes, TotalRecordCount: episodes.length });
        } else if (series)
          send({
            Items: [
              {
                Id: `cat-${series}-ep1`,
                SeriesId: `series-${series}`,
                Type: "Episode",
                Name: "独立故事1",
                IndexNumber: 1,
                ParentIndexNumber: 1,
                PremiereDate: "2026-01-01T00:00:00Z",
                RunTimeTicks: 1420 * 10_000_000,
              },
            ],
            TotalRecordCount: 1,
          });
        else send({ Items: [], TotalRecordCount: 0 });
        return true;
      }
      return false;
    },
  });
  return Object.assign(fixture, {
    dropVarietyLower(value: boolean) {
      missingVarietyLower = value;
    },
  });
}
