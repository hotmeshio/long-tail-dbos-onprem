import { AREA, PACK_REASON } from '../program';
import type { Fault } from './fault';

/** The packer's reasons, each a fault a trial can program at final inspection. */
export const PACKAGING_FAULTS: Fault[] = [
  {
    id: PACK_REASON.COSMETIC,
    area: AREA.PACKAGING,
    label: 'Cosmetic defect',
    emits: 'The packing crew rejects the unit and suggests edging',
    route: 'The unit goes to the reviewer with edging suggested',
    recovery: 'The reviewer follows the suggestion',
  },
  {
    id: PACK_REASON.FIT,
    area: AREA.PACKAGING,
    label: 'Lens fit',
    emits: 'The packing crew rejects the unit and suggests mounting',
    route: 'The unit goes to the reviewer with mounting suggested',
    recovery: 'The reviewer follows the suggestion',
  },
  {
    id: PACK_REASON.PRESCRIPTION,
    area: AREA.PACKAGING,
    label: 'Prescription out of tolerance',
    emits: 'The packing crew rejects the unit and suggests a new print',
    route: 'The unit goes to the reviewer with printing suggested',
    recovery: 'The reviewer prints it again',
  },
  {
    id: PACK_REASON.DAMAGED,
    area: AREA.PACKAGING,
    label: 'Damaged',
    emits: 'The packing crew rejects the unit and suggests a new print',
    route: 'The unit goes to the reviewer with printing suggested',
    recovery: 'The reviewer prints it again',
  },
];
