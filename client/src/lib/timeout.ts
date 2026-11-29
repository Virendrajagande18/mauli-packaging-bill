// One timeout helper for the whole app. Every button and screen uses it:
// if a call stalls (slow network, a webview that never answers), it fails
// with a plain message and the button becomes tappable again — nothing
// ever sits on "Saving…" / "Loading…" forever.

export const SLOW_MSG =
  "This is taking too long. Nothing was changed. Please check the internet and try again.";

export const SAVE_SLOW_MSG =
  "Saving is taking too long, so we stopped waiting. The bill may already be saved — please check the Bills list first. If it is not there, tap Save again.";

/** Runs an async call with a hard time limit. Rejects with an Error whose
    message is safe to show on screen when the limit is hit. */
export function withTimeout<T>(
  run: () => Promise<T>,
  ms: number,
  message: string = SLOW_MSG,
): Promise<T> {
  return Promise.race([
    run(),
    new Promise<T>((_, reject) => {
      setTimeout(() => reject(new Error(message)), ms);
    }),
  ]);
}
