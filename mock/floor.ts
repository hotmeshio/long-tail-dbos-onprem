import { log } from '../src/lib/logger';
import { LOG_EVENTS, PROCESS } from '../src/modules/constants';

/** The order plates meet the stations in. */
const CONVEYOR: readonly string[] = [PROCESS.EDGING, PROCESS.MOUNTING, PROCESS.INSPECTING];

type Arrival = (carrierId: string) => void;

/**
 * The conveyor the mock stations share. A plate enters where the gantry sets
 * it down and meets the stations in order; the last station passes it off the
 * line. A plate a station calls for is set down at that station.
 */
export class Floor {
  private readonly stations = new Map<string, Arrival>();

  /** A station takes its place: it hears of every plate that reaches it. */
  join(process: string, arrive: Arrival): void {
    this.stations.set(process, arrive);
  }

  /** A plate comes onto the conveyor. */
  enter(carrierId: string): void {
    this.move(carrierId, null, CONVEYOR[0]);
  }

  /** A plate is set down at one station. */
  place(carrierId: string, at: string): void {
    this.move(carrierId, null, at);
  }

  /** A station lets a plate go to the next one. */
  pass(carrierId: string, from: string): void {
    this.move(carrierId, from, CONVEYOR[CONVEYOR.indexOf(from) + 1] ?? null);
  }

  private move(carrierId: string, from: string | null, to: string | null): void {
    const arrive = to ? this.stations.get(to) : undefined;
    log(LOG_EVENTS.CONVEYOR_MOVED, { carrierId, from, to: arrive ? to : null });
    arrive?.(carrierId);
  }
}
