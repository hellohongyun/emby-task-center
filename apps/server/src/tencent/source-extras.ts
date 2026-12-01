import { episodeNumber, record, str, validDuration, validId, type RecordValue } from "./parsers";

/** Only explicit supplemental labels qualify; an unnumbered story title remains unresolved. */
export function classifyTencentExtra(
  card: RecordValue,
  cid: string,
  context?: { primaryTitle: string; numberedDirectory: boolean },
): { id: string; title: string; reason: string } | null {
  const p = record(card.params);
  if (
    card.type !== "pc_web_episode_list" ||
    p.cid !== cid ||
    p.is_trailer !== "0" ||
    !validId(str(p.vid)) ||
    !validDuration(p.duration) ||
    episodeNumber(p)
  )
    return null;
  const names = [str(p.title), str(p.c_title_output), str(p.play_title)];
  const label = str(p.title).trim() || str(p.c_title_output).trim();
  const branch = context?.numberedDirectory && label.match(/^(.+?)[·・]([^·・]{2,20}篇)第\s*\d+\s*[集话話]$/);
  if (branch && branch[1].trim() === context!.primaryTitle.trim())
    return { id: str(p.vid), title: str(p.play_title).trim() || label, reason: "主目录之外的明确分支篇章" };
  // Never discard an explicitly numbered episode because its story mentions a song or a small theatre.
  if (
    names.some((title) => /第\s*[\d零〇一二两三四五六七八九十百千]+\s*[集话話回]|\b(?:episode|ep)\s*\d+\b/i.test(title))
  )
    return null;
  if (!label) return null;
  let reason: string | null = null;
  if (/^(?:联动彩蛋|系列回顾)\s*[|｜:：]/.test(label)) reason = "宣传联动或系列回顾视频";
  else if (context?.numberedDirectory && /(?:^|结局\s*)(?:\d+\s*分钟版|导演剪辑版)$/.test(label))
    reason = "主目录之外的其他剪辑版本";
  else if (/角色曲|主题曲|片头曲|片尾曲|推广曲|插曲(?:MV|音乐录影带)|音乐录影带/i.test(label)) reason = "音乐附加视频";
  else if (/小剧场(?:第\s*\d+\s*期|[-—:：\s]|$)/.test(label)) reason = "小剧场附加视频";
  else if (context?.numberedDirectory && /主创揭秘|(?:配音演员|声优|CV).{0,20}(?:访谈|采访|对谈|和你聊聊)/i.test(label))
    reason = "主创或配音访谈附加视频";
  else if (
    /(?:制作组|主创|导演|编剧).{0,12}(?:手写信|致谢信|寄语)|幕后花絮|制作花絮|制作特辑|逐帧拉片特辑|(?:收官|幕后|制作)纪录片/.test(
      label,
    )
  )
    reason = "制作及幕后附加视频";
  return reason ? { id: str(p.vid), title: str(p.play_title).trim() || label, reason } : null;
}
