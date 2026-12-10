import { log } from '../src/lib/logger';
import { LOG_EVENTS, PROCESS } from '../src/modules/constants';

/** The order carriers meet the stations in. */
const CONVEYOR: readonly string[] = [PROCESS.EDGING, PROCESS.MOUNTING, PROCESS.INSPECTING];
/** How often a carrier set aside goes back on the line before the floor gives up on it. */
const MAX_RETURNS = 3;
const BENCH = 'bench';

type Arrival = (carrierId: string) => void;

/**
 * The conveyor the mock stations share: no machine, only travel time. A
 * carrier enters where the gantry sets it down and meets the stations in
 * order, each `transitMs` after it set off; the last station passes it off
 * the line. A carrier a station takes off the line goes to the bench, and
 * `benchMs` later back on the conveyor upstream of the first station, as a
 * reviewer does after a manual cleanup. A carrier bypassed past the last
 * station goes to the bench too.
 */
export class Floor {
  private readonly stations = new Map<string, { arrive: Arrival; stationId?: string }>();
  private readonly returns = new Map<string, number>();

  constructor(private readonly transitMs = 0, private readonly benchMs = 0) {}

  /** A station takes its place: it hears of every carrier that reaches it. */
  join(process: string, arrive: Arrival, stationId?: string): void {
    this.stations.set(process, { arrive, stationId });
  }

  /** The station a carrier meets after this one; null after the last. */
  nextStation(from: string): string | null {
    const next = CONVEYOR[CONVEYOR.indexOf(from) + 1];
    return (next && this.stations.get(next)?.stationId) || null;
  }

  /** The station a carrier coming onto the conveyor meets first. */
  firstStation(): string | null {
    return this.stations.get(CONVEYOR[0])?.stationId ?? null;
  }

  /** A carrier comes onto the conveyor. */
  enter(carrierId: string): void {
    this.move(carrierId, null, CONVEYOR[0]);
  }

  /** A station lets a carrier go to the next one; one bypassed past the last goes to the bench. */
  pass(carrierId: string, from: string, bypassed = false): void {
    const next = CONVEYOR[CONVEYOR.indexOf(from) + 1] ?? null;
    if (!next && bypassed) return this.setAside(carrierId);
    if (!next) this.returns.delete(carrierId);
    this.move(carrierId, from, next);
  }

  /** A carrier taken off the line: a person sets it back on the conveyor upstream. */
  setAside(carrierId: string): void {
    const count = (this.returns.get(carrierId) ?? 0) + 1;
    const kept = count <= MAX_RETURNS;
    log(LOG_EVENTS.CONVEYOR_MOVED, { carrierId, from: null, to: kept ? BENCH : null });
    if (!kept) {
      this.returns.delete(carrierId);
      return;
    }
    this.returns.set(carrierId, count);
    setTimeout(() => this.enter(carrierId), this.benchMs).unref();
  }

  private move(carrierId: string, from: string | null, to: string | null): void {
    const station = to ? this.stations.get(to) : undefined;
    log(LOG_EVENTS.CONVEYOR_MOVED, { carrierId, from, to: station ? to : null });
    if (!station) return;
    if (this.transitMs > 0) setTimeout(() => station.arrive(carrierId), this.transitMs);
    else station.arrive(carrierId);
  }
}
