import { log } from '../src/lib/logger';
import { LINE_STATIONS } from '../src/floor/line-route';
import { LOG_EVENTS } from '../src/modules/constants';

/** The order carriers meet the stations in: the site's route. */
const CONVEYOR: readonly string[] = LINE_STATIONS;
const ON_CONVEYOR = 'conveyor';

/**
 * The conveyor the mock stations share. It decides nothing: a plate reaches a
 * station when the site has parked that station's need for it, and the site's
 * conveyor broker tells the station so ([conveyor](../src/floor/conveyor.ts)).
 * The floor names the station downstream of each, for the exits the machines
 * report, and logs each move.
 */
export class Floor {
  private readonly stations = new Map<string, string>();

  /** A station takes its place on the conveyor. */
  join(process: string, stationId: string): void {
    this.stations.set(process, stationId);
  }

  /** The station a carrier meets after this one; null after the last. */
  nextStation(from: string): string | null {
    const next = CONVEYOR[CONVEYOR.indexOf(from) + 1];
    return (next && this.stations.get(next)) || null;
  }

  /** The station a carrier coming onto the conveyor meets first. */
  firstStation(): string | null {
    return this.stations.get(CONVEYOR[0]) ?? null;
  }

  /** A plate set on the conveyor. */
  enter(carrierId: string): void {
    log(LOG_EVENTS.CONVEYOR_MOVED, { carrierId, from: null, to: ON_CONVEYOR });
  }

  /** A plate leaves a station: back onto the conveyor, or off the line to a person. */
  leave(carrierId: string, from: string, onLine = true): void {
    log(LOG_EVENTS.CONVEYOR_MOVED, { carrierId, from, to: onLine ? ON_CONVEYOR : null });
  }
}
