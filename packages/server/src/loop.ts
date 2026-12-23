// Runs background work repeatedly on a timer.

/**
 * What a loop does after a pass. A duration sets the wait before the next pass, and `"stop"` stops
 * the loop.
 */
export type Next = Temporal.Duration | "stop";

/**
 * Calls `runPass` on a timer, one pass at a time. Each pass resolves to the wait before the next
 * pass, or to `"stop"`. When a pass throws or rejects, the loop calls `onThrow` with the error and
 * uses the `Next` that `onThrow` returns.
 */
export class Loop implements AsyncDisposable {
  private stopped = false;
  private timer: NodeJS.Timeout | undefined = undefined;
  private running: Promise<void> = Promise.resolve();

  constructor(
    private readonly runPass: () => Promise<Next>,
    private readonly onThrow: (error: unknown) => Next,
  ) {}

  /** Schedules the first pass for the next timer tick. */
  start(): void {
    this.schedule(0);
  }

  /**
   * Runs a pass after `delay` milliseconds, and schedules the next one unless the pass returns
   * `"stop"`. Returns immediately when the loop is disposed.
   */
  private schedule(delay: number): void {
    if (this.stopped) {
      return;
    }

    this.timer = setTimeout(() => {
      this.running = Promise.try(this.runPass)
        .catch(this.onThrow)
        .then((next) => {
          if (next !== "stop") {
            this.schedule(next.total("milliseconds"));
          }
        });
    }, delay);
  }

  /** Cancels the next pass and waits for the pass in flight. */
  async [Symbol.asyncDispose](): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }
}
