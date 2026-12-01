import { startEmbyFixture } from "./real-upstream";

export const compositeId = "mzc00200qacompo1";
const names = [
  "荒原来信",
  "启程故地",
  "古城之谜",
  "初见长风",
  "夜渡山关",
  "重归故乡",
  "远征集结",
  "穿越沙海",
  "初探深谷",
  "群星坠落",
  "孤城决战",
  "终章归途",
];
const works = [
  { id: "composite-original", title: "星旅", year: 2002, offset: 0 },
  { id: "composite-sequel", title: "星旅：远征", year: 2007, offset: 6 },
];

export async function startTencentCompositeFixture() {
  let sourceTitle = "星旅远征";
  let missingSequelFive = false;
  const fixture = await startEmbyFixture({
    handle(request, response, url, path) {
      const send = (body: unknown) =>
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (path.startsWith("/tencent/")) {
        if (path.endsWith("getSearchHotListHttp"))
          send({
            data: {
              ErrCode: 0,
              Results: [
                {
                  ChannelID: "3",
                  ChannelName: "动漫",
                  Result: { TotalNum: 1, ListInfo: [{ ID: compositeId, Query: sourceTitle, VideoType: "3" }] },
                },
              ],
            },
          });
        else if (path.includes("PageService/getPage")) {
          let raw = "";
          request.on("data", (chunk: Buffer) => {
            raw += chunk;
          });
          request.on("end", () => {
            const id = JSON.parse(raw).page_params.cid;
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
                              title: sourceTitle,
                              type: "3",
                              cover_year: "2007",
                              broadcast_time: "2007-02-15",
                              episode_all: "12",
                              cover_description: "同一来源目录包含前作与续作，采用独立分集证据识别。",
                            },
                          },
                        ],
                      },
                    },
                  },
                  {
                    type: "pc_web_episode_list",
                    params: { is_all_data: "true", has_next: "false", tabs: "[]" },
                    children_list: {
                      list: {
                        cards: Array.from({ length: 12 }, (_, i) => ({
                          type: "pc_web_episode_list",
                          params: {
                            cid: id,
                            vid: `qacomposite${String(i + 1).padStart(3, "0")}`,
                            title: String(i + 1),
                            play_title: `第${i + 1}集`,
                            video_subtitle: names[i],
                            is_trailer: "0",
                            duration: "1380",
                            uni_imgtag: JSON.stringify({ vip: { text: "VIP" } }),
                          },
                        })),
                      },
                    },
                  },
                ],
              },
            });
          });
        } else response.writeHead(404).end();
        return true;
      }
      if (path === "/Library/VirtualFolders") {
        send([{ ItemId: "composite-anime", Name: "跨作品动画库", CollectionType: "tvshows", Locations: [] }]);
        return true;
      }
      if (path === "/Items") {
        const parent = url.searchParams.get("ParentId");
        if (parent === "composite-anime")
          send({
            Items: works.map((item) => ({
              Id: item.id,
              Name: item.title,
              Type: "Series",
              ProductionYear: item.year,
              Genres: ["动画"],
              ImageTags: {},
              ProviderIds: {},
            })),
            TotalRecordCount: works.length,
          });
        else {
          const work = works.find((item) => item.id === parent);
          const episodes = work
            ? Array.from({ length: 6 }, (_, i) => i + 1)
                .filter((number) => !(missingSequelFive && work.offset === 6 && number === 5))
                .map((number) => ({
                  Id: `${work.id}-e${number}`,
                  SeriesId: work.id,
                  SeriesName: work.title,
                  Type: "Episode",
                  IndexNumber: number,
                  ParentIndexNumber: number <= 3 ? 1 : 2,
                  Name: names[work.offset + number - 1],
                  RunTimeTicks: 1380 * 10_000_000,
                  PremiereDate: `${work.year}-${number <= 3 ? "02-15" : "05-15"}T00:00:00Z`,
                }))
            : [];
          send({ Items: episodes, TotalRecordCount: episodes.length });
        }
        return true;
      }
      return false;
    },
  });
  return Object.assign(fixture, {
    setTitle(value: string) {
      sourceTitle = value;
    },
    dropSequelEpisodeFive(value: boolean) {
      missingSequelFive = value;
    },
  });
}
