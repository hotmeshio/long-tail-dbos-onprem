import type { SiteDb } from './probes';
import type { AppNode, Stack } from './stack';

const TICK_MS = 1_000;

/**
 * Samples which node leads each fleet once a second. A fleet counts as led
 * while a node the fault has not taken away holds its lock; a read that fails
 * (Postgres away) counts as not led. The gap is the longest stretch unled.
 */
export class LeadershipMonitor {
  private readonly unledSince = new Map<string, number>();
  private readonly worst = new Map<string, number>();
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(private readonly stack: Stack, private readonly db: SiteDb, private readonly siteId: string, private readonly fleets: string[], private readonly down: Set<AppNode>) {}

  /** The node leading a fleet now, or null. */
  async leaderOf(fleet: string): Promise<AppNode | null> {
    const [addresses, leaders] = await Promise.all([this.stack.nodeAddresses(), this.db.leaders(this.siteId, [fleet])]);
    const addr = leaders.get(fleet);
    return addr ? addresses.get(addr) ?? null : null;
  }

  start(): void {
    this.timer = setInterval(() => void this.tick(), TICK_MS);
  }

  private async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const now = Date.now();
    let led = new Map<string, boolean>();
    try {
      const [addresses, leaders] = await Promise.all([this.stack.nodeAddresses(), this.db.leaders(this.siteId, this.fleets)]);
      led = new Map(this.fleets.map((fleet) => {
        const node = addresses.get(leaders.get(fleet) ?? '');
        return [fleet, !!node && !this.down.has(node)];
      }));
    } catch {
      /* Postgres away: nothing reads as led */
    }
    for (const fleet of this.fleets) {
      if (led.get(fleet)) {
        const since = this.unledSince.get(fleet);
        if (since !== undefined) this.worst.set(fleet, Math.max(this.worst.get(fleet) ?? 0, now - since));
        this.unledSince.delete(fleet);
      } else if (!this.unledSince.has(fleet)) {
        this.unledSince.set(fleet, now);
      }
    }
    this.busy = false;
  }

  /** The longest any fleet went unled, in ms, counting a stretch still open. */
  longestGap(): { fleet: string; ms: number } | null {
    const now = Date.now();
    let gap: { fleet: string; ms: number } | null = null;
    for (const fleet of this.fleets) {
      const open = this.unledSince.has(fleet) ? now - this.unledSince.get(fleet)! : 0;
      const ms = Math.max(this.worst.get(fleet) ?? 0, open);
      if (ms > 0 && (!gap || ms > gap.ms)) gap = { fleet, ms };
    }
    return gap;
  }

  /** Fleets no live node leads now. */
  unled(): string[] {
    return [...this.unledSince.keys()];
  }

  stop(): void {
    clearInterval(this.timer);
  }
}
