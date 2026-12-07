import { PRINTER_STATE } from '../../../modules/constants';

export type PrinterState = typeof PRINTER_STATE[keyof typeof PRINTER_STATE];

/** The order a broker bound to an idle printer. */
export interface PrintJob {
  needId: string;
  orderId: string;
  gcodeUrl: string;
  sha256: string;
  attempt: number;
}

/** What a printer's twin remembers between states. */
export interface PrinterTwinState {
  state: PrinterState;
  plateSerial: string | null;
  /** The order's print, held from the bind until its plate is harvested. */
  job: PrintJob | null;
  /** The order whose print the printer last held. */
  orderId: string | null;
  /** Why the printer went to servicing. */
  code: string | null;
}

/** What ended the state a printer was in. */
export type PrinterWake =
  | { kind: 'stop' }
  | { kind: 'again' }
  | { kind: 'plated'; plateSerial: string | null }
  | { kind: 'offline' }
  | { kind: 'online' }
  | { kind: 'trouble'; code?: string | null }
  | { kind: 'bound'; job: PrintJob }
  | { kind: 'printed'; ok: boolean; code?: string | null }
  | { kind: 'serviced'; plateSerial: string | null };

const blank = (plateSerial: string | null): PrinterTwinState =>
  plateSerial
    ? { state: PRINTER_STATE.IDLING, plateSerial, job: null, orderId: null, code: null }
    : { state: PRINTER_STATE.PLATING, plateSerial: null, job: null, orderId: null, code: null };

/** A printer's next state. Null ends the twin. */
export function nextPrinterState(twin: PrinterTwinState, wake: PrinterWake): PrinterTwinState | null {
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
      return { ...twin, state: PRINTER_STATE.SERVICING, job: null, orderId: twin.job?.orderId ?? twin.orderId, code: wake.code ?? null };
    case 'plated':
    case 'serviced':
      return blank(wake.plateSerial);
    case 'bound':
      return twin.state === PRINTER_STATE.IDLING ? { ...twin, state: PRINTER_STATE.PRINTING, job: wake.job } : twin;
    case 'printed':
      return {
        ...twin,
        state: wake.ok ? PRINTER_STATE.HARVESTING : PRINTER_STATE.SERVICING,
        job: wake.ok ? twin.job : null,
        orderId: twin.job?.orderId ?? null,
        code: wake.ok ? null : wake.code ?? null,
      };
  }
}
