import { stableMessageId } from '../fleets/spec/envelope';
import { LINE_DEFAULT } from '../modules/constants';

/** A printer's UUID on the machine contract (`printer_id`), the same on every node for one serial. */
export const printerUuid = (serialNumber: string): string => stableMessageId(serialNumber, 'printer');

/** A printer rack: two sides of three rows, filled column by column. */
const RACK = { ROWS: 3, SIDES: 2 } as const;

/** The side of the rack a printer faces, as `printer_side` carries it. */
export const PRINTER_SIDE = { LEFT: 0, RIGHT: 1 } as const;

export interface Cubby { row: number; column: number; side: number }

/**
 * Where in the rack a printer sits, from its position, which is the gantry's
 * travel order: 1 is row 0 left, 2 row 0 right, 3 row 1 left, and so on,
 * column by column. The gantry routes by it, since it keeps no map of printers.
 */
export function cubbyOf(position: number): Cubby {
  const k = position - 1;
  return { row: Math.floor(k / RACK.SIDES) % RACK.ROWS, column: Math.floor(k / (RACK.SIDES * RACK.ROWS)), side: k % RACK.SIDES };
}

/** The position of the printer in a rack place: the inverse of `cubbyOf`. */
export const positionOf = ({ row, column, side }: Cubby): number => column * RACK.SIDES * RACK.ROWS + row * RACK.SIDES + side + 1;

/** Where a printer is installed (`printer_location`): its line and position, `line-01-P03`. */
export const printerLocation = (line: string | null | undefined, position: number): string =>
  `${line || LINE_DEFAULT}-P${String(position).padStart(2, '0')}`;
