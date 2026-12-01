/** Explicit editorial compilations are not independent full-episode releases. */
export function isTencentCompilation(title: string): boolean {
  return /总集篇|合集(?:篇|版)?|合辑(?:篇|版)?|全集剪辑/.test(title.normalize("NFKC"));
}
