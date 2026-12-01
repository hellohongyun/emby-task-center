export interface TencentSegmentDraft {
  libraryItemId: number | undefined;
  season: number;
  sourceStart: number;
  sourceEnd: number | null;
  episodeOffset: number;
  title?: string | null;
  rootName?: string | null;
  available?: boolean;
}

export function segmentError(segments: TencentSegmentDraft[]): string {
  for (let index = 0; index < segments.length; index++) {
    const segment = segments[index]!;
    const prefix = `第 ${index + 1} 段：`;
    if (!segment.libraryItemId) return `${prefix}请选择 Emby 作品。`;
    if (!Number.isInteger(segment.season) || segment.season < 1 || segment.season > 999)
      return `${prefix}分季需为 1–999 的整数。`;
    if (!Number.isInteger(segment.sourceStart) || segment.sourceStart < 1) return `${prefix}腾讯起始集需为正整数。`;
    if (segment.sourceEnd !== null && (!Number.isInteger(segment.sourceEnd) || segment.sourceEnd < segment.sourceStart))
      return `${prefix}结束集需不小于起始集。`;
    if (segment.sourceEnd === null && index !== segments.length - 1) return `${prefix}仅最后一段可不填结束集。`;
    if (!Number.isInteger(segment.episodeOffset) || Math.abs(segment.episodeOffset) > 10000)
      return `${prefix}偏移需为 -10000–10000 的整数。`;
    if (segment.sourceStart + segment.episodeOffset < 1) return `${prefix}映射后的本地起始集必须大于零。`;
    if (index > 0 && segment.sourceStart <= (segments[index - 1]!.sourceEnd ?? Infinity))
      return `${prefix}腾讯集数区间不能重叠，需按起始集排列。`;
    const start = segment.sourceStart + segment.episodeOffset;
    const end = segment.sourceEnd === null ? Infinity : segment.sourceEnd + segment.episodeOffset;
    if (
      segments
        .slice(0, index)
        .some(
          (previous) =>
            previous.libraryItemId === segment.libraryItemId &&
            previous.season === segment.season &&
            start <= (previous.sourceEnd === null ? Infinity : previous.sourceEnd + previous.episodeOffset) &&
            end >= previous.sourceStart + previous.episodeOffset,
        )
    )
      return `${prefix}同一作品同一季的本地集号不能重复用于多个区间。`;
  }
  return "";
}
