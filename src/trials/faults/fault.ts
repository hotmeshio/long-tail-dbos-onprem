import type { Area } from '../program';

/**
 * One fault a trial can program: what the machine (or person) does, the route
 * Long Tail takes, and what brings the unit back. The form, the docs and the
 * mock machines all read the catalog.
 */
export interface Fault {
  id: string;
  area: Area;
  label: string;
  /** What the machine sends, in its own protocol. */
  emits: string;
  /** What it means on the floor: which machine is at fault, and what became of the plate and its print. */
  impact: string;
  /** What Long Tail does with it. */
  route: string;
  /** What brings the unit back on its way. */
  recovery: string;
}
