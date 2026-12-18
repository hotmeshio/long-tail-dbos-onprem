/** One piece of the gantry's work: an action the site sent, named by its `action_id`, or a release of its own. */
export interface GantryTask {
  actionId: string | null;
  run: () => Promise<void>;
}

/**
 * The gantry's internal queue: it takes every accepted action at once and works
 * them one at a time, in the order they came. `onEmpty` runs each time the
 * last piece of work finishes.
 */
export class GantryQueue {
  private readonly tasks: GantryTask[] = [];
  private running: GantryTask | null = null;
  private loop: Promise<void> | null = null;

  constructor(private readonly onEmpty: () => void, private readonly onError: (err: unknown) => void) {}

  push(task: GantryTask): void {
    this.tasks.push(task);
    this.loop ??= this.drain();
  }

  /** The actions taken but not yet started. */
  queued(): string[] {
    return this.tasks.flatMap((task) => (task.actionId ? [task.actionId] : []));
  }

  get busy(): boolean {
    return this.loop !== null;
  }

  /** Resolves once nothing is left to do. */
  async idle(): Promise<void> {
    while (this.loop) await this.loop;
  }

  private async drain(): Promise<void> {
    while (this.tasks.length) {
      this.running = this.tasks.shift()!;
      try {
        await this.running.run();
      } catch (err) {
        this.onError(err);
      } finally {
        this.running = null;
      }
    }
    this.loop = null;
    this.onEmpty();
  }
}
