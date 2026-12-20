// Runs background work again and again on a timer, one pass at a time.

/** Says what a loop does after a pass: wait this long and run again, or stop. */
export type Next = Temporal.Duration | "stop";

/**
 * Runs `pass` on a timer, one pass at a time. The value that a pass resolves to sets the wait
 * before the next pass, or stops the loop. When a pass rejects, `onThrow` decides instead.
 */
export class Loop implements AsyncDisposable {
  private stopped = false;
  private timer: NodeJS.Timeout | undefined = undefined;
  private running: Promise<void> = Promise.resolve();

  constructor(
    private readonly pass: () => Promise<Next>,
    private readonly onThrow: (error: unknown) => Next,
  ) {}

  /** Schedules the first pass for the next timer tick. */
  start(): void {
    this.schedule(0);
  }

  private schedule(delay: number): void {
    if (this.stopped) {
      return;
    }

    this.timer = setTimeout(() => {
      this.running = this.pass()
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
