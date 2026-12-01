import { startEmbyFixture } from "./real-upstream";

export const smartAnimeId = "mzc00200qasmart1";
export const smartExcludedIds = ["mzc00200qasmart2", "mzc00200qasmart3"];
const sourceTitles = ["云海年番", "云海年番 合集版", "云海年番 总集篇"];
const subtitles = ["青莲初现", "远赴云岚", "决战山巅", "重返故城"];
const premieres = ["2017-01-01", "2018-05-06", "2020-03-15", "2021-04-10", "2022-07-31"];
const series = [
  { id: "smart-cloud-animation", title: "云海", year: 2017, root: "smart-anime", genres: ["动画"] },
  { id: "smart-cloud-live", title: "云海 真人版", year: 2022, root: "smart-live", genres: ["剧情"] },
  { id: "smart-cloud-motion", title: "云海 动态漫", year: 2022, root: "smart-anime", genres: ["动画"] },
];

function sourceDetail(id: string) {
  const title = sourceTitles[[smartAnimeId, ...smartExcludedIds].indexOf(id)] ?? "未知";
  return {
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
                    title,
                    type: "3",
                    cover_year: "2022",
                    broadcast_time: "2022-07-31",
                    episode_all: "52",
                    cover_description: "隔离验收：年番归组到原始多季动画的第五季。",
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
              cards: [
                ...[1, 2, 3, 4].map((number) => ({
                  type: "pc_web_episode_list",
                  params: {
                    cid: id,
                    vid: `qasmart${String(number).padStart(3, "0")}`,
                    title: String(number),
                    play_title: `第${number}集`,
                    video_subtitle: subtitles[number - 1],
                    is_trailer: "0",
                    duration: "1415",
                    uni_imgtag: JSON.stringify({ vip: { text: number === 4 ? "超前点映" : "VIP" } }),
                  },
                })),
                ...["角色曲《归途》", "小剧场-游园会"].map((title, index) => ({
                  type: "pc_web_episode_list",
                  params: {
                    cid: id,
                    vid: `qaextras00${index}`,
                    title,
                    c_title_output: title,
                    play_title: title,
                    is_trailer: "0",
                    duration: index === 0 ? "2902" : "144",
                  },
                })),
              ],
            },
          },
        },
      ],
    },
  };
}

function embyEpisodes(id: string) {
  const animation = id === series[0]!.id;
  return (animation ? [1, 2, 3, 4, 5] : [1]).flatMap((season) =>
    (season === 5 ? [1, 2, 3] : [1, 2]).map((number) => ({
      Id: `${id}-s${season}e${number}`,
      SeriesId: id,
      SeriesName: series.find((item) => item.id === id)?.title,
      Type: "Episode",
      IndexNumber: number,
      ParentIndexNumber: season,
      Name: animation && season === 5 ? subtitles[number - 1] : `其他剧情 ${season}-${number}`,
      PremiereDate: `${animation ? premieres[season - 1] : "2022-07-31"}T00:00:00Z`,
      RunTimeTicks: (animation && season === 5 ? 1415 : 600) * 10_000_000,
    })),
  );
}

export async function startTencentSmartFixture() {
  return startEmbyFixture({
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
                  Result: {
                    TotalNum: 3,
                    ListInfo: [smartAnimeId, ...smartExcludedIds].map((ID, index) => ({
                      ID,
                      Query: sourceTitles[index],
                      VideoType: "3",
                    })),
                  },
                },
              ],
            },
          });
        else if (path.includes("PageService/getPage")) {
          let raw = "";
          request.on("data", (chunk: Buffer) => {
            raw += chunk;
          });
          request.on("end", () => send(sourceDetail(JSON.parse(raw).page_params.cid)));
        } else response.writeHead(404).end();
        return true;
      }
      if (path === "/Library/VirtualFolders") {
        send([
          { ItemId: "smart-anime", Name: "隔离动画库", CollectionType: "tvshows", Locations: [] },
          { ItemId: "smart-live", Name: "隔离真人剧库", CollectionType: "tvshows", Locations: [] },
        ]);
        return true;
      }
      if (path === "/Items") {
        const parent = url.searchParams.get("ParentId");
        const roots = series.filter((item) => item.root === parent);
        if (roots.length)
          send({
            Items: roots.map((item) => ({
              Id: item.id,
              Name: item.title,
              Type: "Series",
              ProductionYear: item.year,
              Genres: item.genres,
              ProviderIds: {},
              ImageTags: {},
            })),
            TotalRecordCount: roots.length,
          });
        else if (series.some((item) => item.id === parent)) {
          const episodes = embyEpisodes(parent!);
          send({ Items: episodes, TotalRecordCount: episodes.length });
        } else send({ Items: [], TotalRecordCount: 0 });
        return true;
      }
      return false;
    },
  });
}
