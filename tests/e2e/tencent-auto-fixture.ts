import { startEmbyFixture } from "./real-upstream";

export const autoCloudId = "mzc00200qaauto1";
export const autoMountainId = "mzc00200qaauto2";
export const autoCloud6Id = "mzc00200qaauto6";
const mountainSubtitles = ["故乡重逢", "迷雾深林", "旧城寻踪", "长街之战", "重返山川", "终局之约"];
const roots = [
  { ItemId: "auto-anime", Name: "隔离动画库", CollectionType: "tvshows", Locations: [] },
  { ItemId: "auto-live", Name: "隔离真人剧库", CollectionType: "tvshows", Locations: [] },
];
const series = [
  { id: "auto-cloud", title: "云海", year: 2017, root: "auto-anime", seasons: 6, anime: true },
  { id: "auto-cloud-live", title: "云海 真人版", year: 2026, root: "auto-live", seasons: 7, anime: false },
  { id: "auto-mountain", title: "山川", year: 2018, root: "auto-anime", seasons: 1, anime: true },
  { id: "auto-mountain-live", title: "山川", year: 2021, root: "auto-live", seasons: 1, anime: false },
];
const titleOf = (id: string) => (id === autoCloudId ? "云海 第七季" : id === autoCloud6Id ? "云海 第六季" : "山川");
const premiereOf = (id: string) =>
  id === autoCloudId ? "2026-11-01" : id === autoCloud6Id ? "2022-01-01" : "2018-05-01";
const navigation = (id: string, title: string) => ({
  type: "pc_web_episode_list",
  params: {
    "card_render@item_type": "28",
    page_type: "detail_operation",
    page_id: "vsite_episode_list",
    page_context: `cid=${id}`,
    title,
  },
});

function video(id: string, number: number, part?: "上" | "下") {
  return {
    type: "pc_web_episode_list",
    params: {
      cid: id,
      vid: `qaauto${id === autoCloudId ? "cloud" : id === autoCloud6Id ? "cloudsix" : "mountain"}${number}${part === "上" ? "u" : part === "下" ? "d" : "n"}`,
      title: `${number}${part ?? ""}`,
      play_title: `第${number}集`,
      c_title_output: String(number),
      video_subtitle:
        id === autoCloudId
          ? `七季故事${number}`
          : id === autoCloud6Id
            ? `隔离故事6-${number}`
            : mountainSubtitles[number - 1],
      is_trailer: "0",
      duration: part ? "710" : id === autoCloud6Id ? "1300" : "1420",
      uni_imgtag: JSON.stringify({ vip: { text: number === (id === autoCloudId ? 3 : 6) ? "超前点映" : "VIP" } }),
    },
  };
}
function sourceDetail(id: string) {
  const episodes =
    id === autoCloudId || id === autoCloud6Id
      ? [1, 2, 3].map((n) => video(id, n))
      : [1, 2, 3, 4, 5, 6].flatMap((n) => (n === 4 ? [video(id, n, "上"), video(id, n, "下")] : [video(id, n)]));
  const extras =
    id === autoMountainId
      ? [
          { cid: id, vid: "qaautodirector1", title: "导演剪辑版", play_title: "山川 导演剪辑版" },
          { cid: id, vid: "qaautorole01", title: "山川·角色篇第1集", play_title: "山川·角色篇第1集" },
        ].map((params) => ({ type: "pc_web_episode_list", params: { ...params, is_trailer: "0", duration: "1450" } }))
      : [];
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
                    title: titleOf(id),
                    type: "3",
                    cover_year: id === autoCloudId ? "2026" : id === autoCloud6Id ? "2022" : "2018",
                    broadcast_time: premiereOf(id),
                    episode_all: "52",
                    cover_description: "隔离自动识别验收，不进行人工关联。",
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
                ...episodes,
                ...extras,
                ...(id === autoCloudId
                  ? [navigation(autoCloud6Id, titleOf(autoCloud6Id))]
                  : id === autoCloud6Id
                    ? [navigation(autoCloudId, titleOf(autoCloudId))]
                    : [navigation("mzc00200qabranch1", "山川II")]),
              ],
            },
          },
        },
      ],
    },
  };
}
function episodeRows(id: string) {
  const item = series.find((entry) => entry.id === id)!;
  return Array.from({ length: item.seasons }, (_, i) => i + 1).flatMap((season) =>
    Array.from({ length: id === "auto-mountain" ? 5 : 3 }, (_, i) => i + 1).map((number) => ({
      Id: `${id}-s${season}e${number}`,
      SeriesId: id,
      SeriesName: item.title,
      Type: "Episode",
      IndexNumber: number,
      ParentIndexNumber: season,
      Name:
        id === "auto-mountain" ? mountainSubtitles[number - 1]?.replace("重逢", "重会") : `隔离故事${season}-${number}`,
      PremiereDate: `${id === "auto-mountain" ? "2018-05-08" : id === "auto-cloud-live" ? (season === 7 ? "2026-11-01" : `${2016 + season}-01-01`) : `${item.year + season - 1}-01-01`}T00:00:00Z`,
      RunTimeTicks: (id === "auto-mountain" ? (number === 4 ? 1420 : 1415) : 1300) * 10_000_000,
    })),
  );
}

export async function startTencentAutoFixture() {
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
                    ListInfo: [autoCloudId, autoCloud6Id, autoMountainId].map((ID) => ({
                      ID,
                      Query: titleOf(ID),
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
        send(roots);
        return true;
      }
      if (path === "/Items") {
        const parent = url.searchParams.get("ParentId");
        const found = series.filter((item) => item.root === parent);
        if (found.length)
          send({
            Items: found.map((item) => ({
              Id: item.id,
              Name: item.title,
              Type: "Series",
              ProductionYear: item.year,
              Genres: item.anime ? ["动画"] : ["剧情"],
              ProviderIds: {},
              ImageTags: {},
            })),
            TotalRecordCount: found.length,
          });
        else if (series.some((item) => item.id === parent)) {
          const rows = episodeRows(parent!);
          send({ Items: rows, TotalRecordCount: rows.length });
        } else send({ Items: [], TotalRecordCount: 0 });
        return true;
      }
      return false;
    },
  });
}
