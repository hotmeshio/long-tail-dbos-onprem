import { Machines } from '@hotmeshio/long-tail';

import type { PrintJob, PrinterState } from './printer-states';

export interface PrinterTwinInput {
  siteId: string;
  fleetId: string;
  machineId: string;
  serialNumber: string;
  printTimeout: string;
  /** A printer on the manual line: it prints on its own bed, and a person picks each frame off by hand. */
  plateless?: boolean;
  generation?: number;
  state?: PrinterState;
  carrierId?: string | null;
  job?: PrintJob | null;
  unitId?: string | null;
  code?: string | null;
  note?: string | null;
  unsent?: number;
}

/** The facets the twin names on its rows; its line, cell, position and profile come from the registry. */
export const facetsOf = (input: PrinterTwinInput) => ({
  siteId: input.siteId,
  fleetId: input.fleetId,
  machineId: input.machineId,
  serialNumber: input.serialNumber,
});

/** The account the printer's fleet acts as. */
export const fleetAccount = (input: PrinterTwinInput) => Machines.controllerName(input.siteId, input.fleetId);
