import { stableMessageId } from '../fleets/spec/envelope';
import { LINE_DEFAULT } from '../modules/constants';

/** A printer's UUID on the machine contract (`printer_id`), the same on every node for one serial. */
export const printerUuid = (serialNumber: string): string => stableMessageId(serialNumber, 'printer');

/** Where a printer is installed (`printer_location`): its line and position, `line-01-P03`. */
export const printerLocation = (line: string | null | undefined, position: number): string =>
  `${line || LINE_DEFAULT}-P${String(position).padStart(2, '0')}`;
