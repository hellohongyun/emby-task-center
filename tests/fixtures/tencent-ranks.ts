/** Reduced official GetHotListHttp response shape, used only by isolated tests. */
export const chartNames = { hot: "热播榜", rising: "飙升榜", upcoming: "期待榜" } as const;
export type Chart = keyof typeof chartNames;
export const chartDescriptions = {
  hot: "按实时热度值排序",
  rising: "按实时飙升幅度排序",
  upcoming: "按昨日内容热度和新增预约量排序",
};
export function chartFrame(
  board: Chart,
  page: number,
  pageSize: number,
  total: number,
  options: { main?: string; suffix?: string } = {},
) {
  const main = options.main ?? "fixture-anime",
    suffix = options.suffix ?? "v1";
  const count = Math.max(0, Math.min(pageSize, total - page * pageSize));
  return {
    ret: 0,
    msg: "",
    data: {
      errorCode: 0,
      errorMsg: "",
      type: 3,
      hotRank: {
        filters: {
          firstLine: {
            paramName: "rankMain",
            filterValue: [
              { name: "动漫", paramVal: main },
              { name: "电影", paramVal: "fixture-movie" },
            ],
          },
          secondLine: {
            paramName: "rankSub",
            filterValue: Object.entries(chartNames).map(([key, name]) => ({ name, paramVal: `${key}-${suffix}` })),
          },
        },
        filterValue: "",
        totalNum: total,
        desc: chartDescriptions[board],
        itemList: Array.from({ length: count }, (_, index) => {
          const number = page * pageSize + index + 1;
          return {
            doc: { dataType: 2, id: `mzc00200qa${String(number).padStart(4, "0")}`, hotNum: "123" },
            videoInfo: {
              videoType: 3,
              siteENName: "qq",
              title: `榜单动漫${number}`,
              year: 2026,
              imgUrl: `https://puui.qpic.cn/example/${number}/0`,
            },
          };
        }),
      },
    },
  };
}
export function chartTerminal() {
  const frame = chartFrame("hot", 0, 30, 0);
  frame.data.hotRank.filters.firstLine.filterValue = [];
  frame.data.hotRank.filters.secondLine.filterValue = [];
  frame.data.hotRank.desc = "";
  return frame;
}
