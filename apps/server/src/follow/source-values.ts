export function sourceRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

export function sourceInteger(value: unknown, minimum = 1): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum ? value : null;
}

export function sourceTmdbId(value: unknown): number | null {
  return sourceInteger(typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value);
}

export function sourceProviderTmdbIds(value: unknown): number[] {
  return Object.entries(sourceRecord(value) ?? {})
    .filter(([key]) => key.toLowerCase() === "tmdb")
    .map(([, id]) => sourceTmdbId(id))
    .filter((id): id is number => id !== null);
}

export function sourceDate(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}(?:$|T)/.test(value)) return null;
  const date = value.slice(0, 10);
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : null;
}

export function sourceText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function sourcePathIds(path: string | null): number[] {
  if (!path) return [];
  let sourcePath = path;
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(path)) {
    try {
      sourcePath = new URL(path).pathname;
    } catch {
      return [];
    }
  }
  // Paths can contain URL-encoded tags, but a malformed escape in a local filename is legal.
  let decoded = sourcePath;
  try {
    decoded = decodeURIComponent(sourcePath);
  } catch {
    // Keep the reported path.
  }
  const marker = /\{\s*tmdb(?:id)?\s*[-=:]\s*(\d+)\s*\}|\[\s*tmdb(?:id)?\s*[-=:]\s*(\d+)\s*\]/gi;
  return [...new Set([...decoded.matchAll(marker)].map((match) => sourceTmdbId(match[1] ?? match[2])))].filter(
    (id): id is number => id !== null,
  );
}

export function sourceTitle(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\p{P}\p{Z}\s]+/gu, "");
}

export async function mapSources<T, R>(
  values: readonly T[],
  limit: number,
  read: (value: T) => Promise<R>,
): Promise<R[]> {
  const result: R[] = [];
  let index = 0;
  async function drain() {
    while (index < values.length) {
      const position = index++;
      result[position] = await read(values[position]!);
    }
  }
  await Promise.all(Array.from({ length: Math.min(values.length, limit) }, drain));
  return result;
}
