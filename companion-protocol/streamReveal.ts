/**
 * Paced reveal for a streaming assistant reply.
 *
 * The kernel flushes provider output every 50 ms, so a fast model lands a
 * whole paragraph in one chunk and the reply pops in. The renderer releases
 * the text it already holds at a steady reading pace, accelerating when a
 * backlog builds so it never trails the stream by more than a beat. Nothing
 * here delays the stream itself: when the run ends the caller shows the rest.
 */
/** Steady pace while the stream keeps up: brisk, but readable as it lands. */
export const STREAM_REVEAL_BASE_CPS = 140;
/** A backlog drains within this window, however large the chunk. */
export const STREAM_REVEAL_CATCH_UP_MS = 600;

/**
 * How far the reveal reaches after `elapsedMs`. Never overshoots `target`,
 * and never goes backwards beyond it (text that shrank is clamped).
 */
export function advanceReveal(revealed: number, target: number, elapsedMs: number): number {
  if (revealed >= target) return target;
  if (elapsedMs <= 0) return revealed;
  const backlog = target - revealed;
  const cps = Math.max(STREAM_REVEAL_BASE_CPS, (backlog * 1000) / STREAM_REVEAL_CATCH_UP_MS);
  // Always move at least one character so a tiny backlog cannot stall.
  const step = Math.max(1, Math.round((cps * elapsedMs) / 1000));
  return Math.min(target, revealed + step);
}

/**
 * Once the stream has stopped, whatever is still held drains over this
 * window. Runs often end within a few hundred milliseconds of the last
 * chunk, so showing the rest at once would bring the pop straight back.
 */
export const STREAM_REVEAL_FINISH_MS = 300;

/**
 * Drain the text left after the stream stopped: linear, so `backlog` (what
 * was held when it stopped) is fully shown within `STREAM_REVEAL_FINISH_MS`,
 * and never slower than the steady pace.
 */
export function finishReveal(
  revealed: number,
  target: number,
  backlog: number,
  elapsedMs: number,
): number {
  if (revealed >= target) return target;
  if (elapsedMs <= 0) return revealed;
  const cps = Math.max(STREAM_REVEAL_BASE_CPS, (backlog * 1000) / STREAM_REVEAL_FINISH_MS);
  const step = Math.max(1, Math.round((cps * elapsedMs) / 1000));
  return Math.min(target, revealed + step);
}
