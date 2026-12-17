import { OTHER_REASON } from '../modules/constants';
import type { Choices, Lookup } from './lookup';

/** The reasons a person sends a printer to servicing: from its row, or from a frame's harvest; read as `lookup.serviceReasons`. */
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

/** What a person may see on a print from the printer's row; read as `lookup.defects`. */
export const PRINTER_DEFECTS: Lookup<Choices> = {
  domain: 'printer',
  key: 'defects',
  as: 'defects',
  data: {
    items: [
      { value: 'stringing', label: 'Stringing' },
      { value: 'blobs', label: 'Blobs' },
      { value: 'gaps', label: 'Gaps' },
      { value: 'rough-top', label: 'Rough top' },
      { value: 'elephant-foot', label: 'Elephant foot' },
    ],
  },
};

/** The reasons a person sends the gantry to servicing from its row; read as `lookup.serviceReasons`. */
export const GANTRY_SERVICE_REASONS: Lookup<Choices> = {
  domain: 'gantry',
  key: 'service-reasons',
  as: 'serviceReasons',
  data: {
    items: [
      { value: 'jam', label: 'Jammed' },
      { value: 'plate-misaligned', label: 'Plate misaligned' },
      { value: 'gripper', label: 'Gripper fault' },
      { value: OTHER_REASON, label: 'Other' },
    ],
  },
};

/** The lookups a printer's twin pins each generation, for the Step In form on its rows. */
export const PRINTER_LOOKUPS: Lookup[] = [PRINTER_SERVICE_REASONS, PRINTER_DEFECTS];
/** The lookups the gantry's twin pins each generation. */
export const GANTRY_LOOKUPS: Lookup[] = [GANTRY_SERVICE_REASONS];

/** Every machine lookup. */
export const MACHINE_LOOKUPS: Lookup[] = [...PRINTER_LOOKUPS, ...GANTRY_LOOKUPS];
