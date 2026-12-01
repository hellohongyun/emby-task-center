/** Undefined revisions are injected legacy/test sources and keep their existing scheduling semantics. */
export function tencentSourceChanged(current: string | undefined, saved: string | undefined): boolean {
  return !!current && current !== saved;
}
