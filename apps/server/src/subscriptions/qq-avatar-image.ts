import { createHash } from "node:crypto";
import { fetchImage } from "../util/image-request";
import { qqAvatarUrl } from "./member-profile";

const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");
const jpegSignature = Buffer.from("ffd8ff", "hex");
// q1.qlogo.cn fallback image returned for known invalid numbers 0 and 00000.
const defaultAvatarHash = "20005763993af7e0ed37add100182e29c804d48f439befe320c3b817e25b2afa";

export async function fetchQqAvatar(qqNumber: string, signal?: AbortSignal) {
  const url = qqAvatarUrl(qqNumber);
  const result = await fetchImage(url, {
    timeoutMs: 4000,
    maxBytes: 1024 * 1024,
    allowUrl: (target) => target === url,
    headers: { "Cache-Control": "no-cache" },
    signal,
  });
  const { body } = result;
  if (createHash("sha256").update(body).digest("hex") === defaultAvatarHash) return null;
  const contentType = result.contentType.split(";")[0]?.trim().toLowerCase();
  if (contentType === "image/png" && body.subarray(0, pngSignature.length).equals(pngSignature))
    return { contentType, body };
  if (contentType === "image/jpeg" && body.subarray(0, jpegSignature.length).equals(jpegSignature))
    return { contentType, body };
  throw new Error("qq_avatar_invalid_format");
}
