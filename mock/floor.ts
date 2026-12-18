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
  private readonly entries = new Map<string, (carrierId: string) => void>();

  /** A station takes its place on the conveyor; `arrive` takes a plate the conveyor carries to it unasked. */
  join(process: string, stationId: string, arrive?: (carrierId: string) => void): void {
    this.stations.set(process, stationId);
    if (arrive) this.entries.set(process, arrive);
  }

  /**
   * A plate with no work waiting for it rides on to the next station, as a
   * real conveyor carries it: a plate that failed its work, or one a station
   * bypassed. Off the end of the line it leaves for a person.
   */
  carry(carrierId: string, from: string, rideMs: number): void {
    const next = CONVEYOR[CONVEYOR.indexOf(from) + 1];
    const arrive = next ? this.entries.get(next) : undefined;
    log(LOG_EVENTS.CONVEYOR_MOVED, { carrierId, from, to: arrive ? next : null });
    if (arrive) setTimeout(() => arrive(carrierId), rideMs);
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
