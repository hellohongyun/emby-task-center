import type { TencentBoardEntry, TencentCategory } from "@emby-task-center/contracts/tencent-anime";
import type { createTencentFetch } from "./fetch";
import { array, imageUrl, record, str, validId } from "./parsers";
import { categoryField, categorySource } from "./source-categories";

const URL =
  "https://pbaccess.video.qq.com/trpc.tencentvideohotlistdata.hotlistdata.DoSearchHotListHttp/getSearchHotListHttp";
const SIZE = 50;
function channelOf(value: unknown, category: TencentCategory, channelId?: string) {
  const root = record(value),
    data = record(root.data);
  if ((root.ret !== undefined && root.ret !== 0) || data.ErrCode !== 0 || !Array.isArray(data.Results))
    throw new Error("腾讯热搜接口或分类结构异常");
  const channels = array(data.Results)
    .map(record)
    .filter((item) => item.ChannelName === categorySource(category).name);
  if (
    channels.length !== 1 ||
    !/^\d{1,5}$/.test(str(channels[0].ChannelID)) ||
    (channelId !== undefined && channels[0].ChannelID !== channelId)
  )
    throw new Error("腾讯热搜分类身份无法确认");
  return channels[0];
}

export function createTencentSearchSource(request: ReturnType<typeof createTencentFetch>) {
  return async (category: TencentCategory = "anime", signal?: AbortSignal): Promise<TencentBoardEntry[]> => {
    // The official ranks page requests an empty ChannelID to discover its complete channel list.
    let value = await request(`${URL}?ChannelID=&PageSize=${SIZE}&PageNum=0&SceneID=2`, undefined, signal);
    const channelId = str(channelOf(value, category).ChannelID),
      entries: TencentBoardEntry[] = [];
    let total = 1;
    for (let page = 0; entries.length < total && page < 20; page++) {
      if (page)
        value = await request(
          `${URL}?ChannelID=${channelId}&PageSize=${SIZE}&PageNum=${page}&SceneID=2`,
          undefined,
          signal,
        );
      const channel = channelOf(value, category, channelId),
        result = record(channel.Result),
        raw = array(result.ListInfo);
      const count = result.TotalNum;
      if (
        !Number.isSafeInteger(count) ||
        Number(count) < 1 ||
        Number(count) > 1000 ||
        (page > 0 && count !== total) ||
        raw.length !== Math.min(SIZE, Number(count) - page * SIZE)
      )
        throw new Error("腾讯热搜分页不完整或重复，保留上次有效数据");
      total = Number(count);
      for (const row of raw.map(record)) {
        const id = str(row.ID),
          title = str(row.Query).trim();
        if (!validId(id) || !title || String(row.VideoType) !== String(categorySource(category).videoType))
          throw new Error("腾讯热搜作品身份或分类无法确认");
        entries.push({
          ...categoryField(category),
          id,
          title,
          rank: entries.length + 1,
          year: null,
          posterUrl: imageUrl(row.HzImgURL),
        });
      }
    }
    if (entries.length !== total || new Set(entries.map((e) => e.id)).size !== entries.length)
      throw new Error("腾讯热搜分页不完整或重复，保留上次有效数据");
    return entries;
  };
}
