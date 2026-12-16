import { AREA, PACK_REASON } from '../program';
import type { Fault } from './fault';

/** The packer's reasons, each a fault a trial can program at final inspection. */
export const PACKAGING_FAULTS: Fault[] = [
  {
    id: PACK_REASON.COSMETIC,
    area: AREA.PACKAGING,
    label: 'Cosmetic defect',
    emits: 'The packing crew rejects the unit and suggests edging',
    impact: 'The unit is sound but marked; another pass at edging can clean it up',
    route: 'The unit goes to automated reviewing with edging suggested',
    recovery: 'The reviewer follows the suggestion',
  },
  {
    id: PACK_REASON.FIT,
    area: AREA.PACKAGING,
    label: 'Lens fit',
    emits: 'The packing crew rejects the unit and suggests mounting',
    impact: 'The lens does not sit in its frame; mounting can seat it again',
    route: 'The unit goes to automated reviewing with mounting suggested',
    recovery: 'The reviewer follows the suggestion',
  },
  {
    id: PACK_REASON.PRESCRIPTION,
    area: AREA.PACKAGING,
    label: 'Prescription out of tolerance',
    emits: 'The packing crew rejects the unit and suggests a new print',
    impact: 'The print itself is out of tolerance: scrap, so the unit prints again',
    route: 'The unit goes to automated reviewing with printing suggested',
    recovery: 'The reviewer prints it again',
  },
  {
    id: PACK_REASON.DAMAGED,
    area: AREA.PACKAGING,
    label: 'Damaged',
    emits: 'The packing crew rejects the unit and suggests a new print',
    impact: 'The unit was damaged on the line: scrap, so the unit prints again',
    route: 'The unit goes to automated reviewing with printing suggested',
    recovery: 'The reviewer prints it again',
  },
];
