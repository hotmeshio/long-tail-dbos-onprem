import { faultsOf } from './faults';
import { ANY, AREA, type Area, type TrialProgram } from './program';

/** One try at an area: the unit, which try this is, and for a station its process and the plate's visit. */
export interface Try {
  unitId: string;
  /** 1 for a unit's first try at the area, counting up. */
  attempt: number;
  /** 1 for a plate's first visit to a station; later visits run clean. */
  visit?: number;
  /** The station's process. */
  process?: string;
}

const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;
const SPAN = 0x1_0000_0000;

/** A number in [0, 1) from a string, the same on every machine. */
export function roll(text: string): number {
  let hash = FNV_OFFSET;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash / SPAN;
}

/**
 * The fault that strikes this try, or null. The same program and try always
 * give the same answer, so a seed replays a trial. A fault strikes only on a
 * unit's first `faultAttempts` tries and a plate's first visit, so every unit
 * finishes.
 */
export function strikes(program: TrialProgram, area: Area, tried: Try): string | null {
  const trouble = program[area];
  if (!trouble || !(trouble.rate > 0)) return null;
  if (tried.attempt > program.faultAttempts || (tried.visit ?? 1) > 1) return null;
  if (area === AREA.STATION && program.station.at !== ANY && program.station.at !== tried.process) return null;
  const key = `${program.seed}|${area}|${tried.unitId}|${tried.attempt}|${tried.process ?? ''}`;
  if (roll(key) * 100 >= trouble.rate) return null;
  if (trouble.kind !== ANY) return trouble.kind;
  const kinds = faultsOf(area).map((fault) => fault.id);
  return kinds[Math.floor(roll(`${key}|kind`) * kinds.length)] ?? null;
}
