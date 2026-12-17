import { PRINTER_STATE } from '../../../modules/constants';

export type PrinterState = typeof PRINTER_STATE[keyof typeof PRINTER_STATE];

/** The unit a broker bound to an idle printer, and where its print stands on the printer. */
export interface PrintJob {
  needId: string;
  unitId: string;
  orderId: string;
  /** The unit's sales order, which a manual frame's harvest row is found by. */
  salesOrderId?: string;
  gcodeUrl: string;
  sha256: string;
  attempt: number;
  /** The file on the printer's SD card, once staged over FTPS. */
  file?: { name: string; url: string };
  /** The print job sent to the printer, once parked. */
  jobId?: string;
  /** The printer paused this print with an error; a person decides its fate. */
  paused?: boolean;
}

/** What a printer's twin remembers between states. */
export interface PrinterTwinState {
  state: PrinterState;
  carrierId: string | null;
  /** The unit's print, held from the bind until its plate is harvested. */
  job: PrintJob | null;
  /** The unit whose print the printer last held. */
  unitId: string | null;
  /** Why the printer went to servicing. */
  code: string | null;
  /** What a person said when they sent it there. */
  note?: string | null;
  /** Print jobs in a row the printer never took, since it last idled clear; a second sends it to servicing. */
  unsent?: number;
}

/** What ended the state a printer was in. */
export type PrinterWake =
  | { kind: 'stop' }
  | { kind: 'again' }
  | { kind: 'plated'; carrierId: string | null }
  | { kind: 'offline' }
  | { kind: 'online' }
  | { kind: 'trouble'; code?: string | null; note?: string | null }
  | { kind: 'bound'; job: PrintJob }
  | { kind: 'printed'; ok: boolean; code?: string | null; job?: PrintJob; note?: string | null }
  /** The gateway withdrew the print job before the printer took it: nothing printed. */
  | { kind: 'unsent'; code: string }
  | { kind: 'paused'; code: string | null; job: PrintJob; note?: string | null }
  | { kind: 'resumed' }
  | { kind: 'serviced'; carrierId: string | null };

/** Print jobs in a row a printer may leave untaken before it goes to servicing. */
export const UNSENT_LIMIT = 2;

/** A cleared printer: idle on a blank plate, or plating without one. A plateless printer is idle on its own bed. */
const blank = (carrierId: string | null, plateless: boolean): PrinterTwinState =>
  carrierId || plateless
    ? { state: PRINTER_STATE.IDLING, carrierId, job: null, unitId: null, code: null, note: null }
    : { state: PRINTER_STATE.PLATING, carrierId: null, job: null, unitId: null, code: null, note: null };

/** A printer's next state. Null ends the twin. */
export function nextPrinterState(twin: PrinterTwinState, wake: PrinterWake, plateless = false): PrinterTwinState | null {
  switch (wake.kind) {
    case 'stop':
      return null;
    case 'again':
      return twin;
    case 'offline':
      return twin.state === PRINTER_STATE.IDLING ? { ...twin, state: PRINTER_STATE.OFFLINE } : twin;
    case 'online':
      return twin.state === PRINTER_STATE.OFFLINE ? { ...twin, state: PRINTER_STATE.IDLING } : twin;
    case 'trouble':
      return { ...twin, state: PRINTER_STATE.SERVICING, job: null, unitId: twin.job?.unitId ?? twin.unitId, code: wake.code ?? null, note: wake.note ?? null };
    case 'plated':
    case 'serviced':
      return blank(wake.carrierId, plateless);
    case 'bound':
      return twin.state === PRINTER_STATE.IDLING ? { ...twin, state: PRINTER_STATE.PRINTING, job: wake.job } : twin;
    case 'unsent': {
      const unsent = (twin.unsent ?? 0) + 1;
      if (unsent >= UNSENT_LIMIT) return { ...twin, state: PRINTER_STATE.SERVICING, job: null, unitId: twin.job?.unitId ?? null, code: wake.code, note: null };
      return { ...twin, state: PRINTER_STATE.IDLING, job: null, unitId: null, code: null, note: null, unsent };
    }
    case 'printed':
      return {
        ...twin,
        state: wake.ok ? PRINTER_STATE.HARVESTING : PRINTER_STATE.SERVICING,
        job: wake.ok ? wake.job ?? twin.job : null,
        unitId: twin.job?.unitId ?? null,
        code: wake.ok ? null : wake.code ?? null,
        note: wake.ok ? null : wake.note ?? null,
      };
    case 'paused':
      return { ...twin, state: PRINTER_STATE.SERVICING, job: { ...wake.job, paused: true }, unitId: wake.job.unitId, code: wake.code, note: wake.note ?? null };
    case 'resumed':
      return twin.job ? { ...twin, state: PRINTER_STATE.PRINTING, job: { ...twin.job, paused: false }, code: null, note: null } : twin;
  }
}
