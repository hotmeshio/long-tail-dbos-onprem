import { OTHER_REASON } from '../modules/constants';
import type { Choices, Lookup } from './lookup';

/** The reasons a person sends a printer to servicing: from its row, or from the harvest; read as `lookup.serviceReasons`. */
export const PRINTER_SERVICE_REASONS: Lookup<Choices> = {
  domain: 'printer',
  key: 'service-reasons',
  as: 'serviceReasons',
  data: {
    items: [
      { value: 'spaghetti', label: 'Spaghetti' },
      { value: 'first-layer', label: 'First layer did not stick' },
      { value: 'warping', label: 'Warping' },
      { value: 'layer-shift', label: 'Layer shift' },
      { value: 'nozzle-clog', label: 'Nozzle clog' },
      { value: 'wrong-filament', label: 'Wrong filament' },
      { value: OTHER_REASON, label: 'Other' },
    ],
  },
};

/** Every machine lookup. */
export const MACHINE_LOOKUPS: Lookup[] = [PRINTER_SERVICE_REASONS];
