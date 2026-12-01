/** A valid official category configuration explicitly omits the requested chart. */
export class TencentBoardUnsupportedError extends Error {
  readonly code = "TENCENT_BOARD_UNSUPPORTED";
  constructor(message: string) {
    super(message);
    this.name = "TencentBoardUnsupportedError";
  }
}

export function isTencentBoardUnsupportedError(error: unknown): error is TencentBoardUnsupportedError {
  return (
    error instanceof TencentBoardUnsupportedError ||
    (!!error && typeof error === "object" && "code" in error && error.code === "TENCENT_BOARD_UNSUPPORTED")
  );
}
