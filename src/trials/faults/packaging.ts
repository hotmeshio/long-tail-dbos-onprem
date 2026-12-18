import { AREA, PACK_REASON } from '../program';
import type { Fault } from './fault';

/** The packer's reasons, each a fault a trial can program at final inspection. */
export const PACKAGING_FAULTS: Fault[] = [
  {
    id: PACK_REASON.COSMETIC,
    area: AREA.PACKAGING,
    label: 'Cosmetic defect',
    emits: 'The packing crew rejects the unit and suggests trimming',
    impact: 'The unit is sound but its edge is rough; another pass at trimming can clean it up',
    route: 'The unit goes to automated reviewing with trimming suggested',
    recovery: 'The reviewer follows the suggestion',
  },
  {
    id: PACK_REASON.FIT,
    area: AREA.PACKAGING,
    label: 'Cover fit',
    emits: 'The packing crew rejects the unit and suggests covering',
    impact: 'The cover does not sit flat on the part; covering can lay it again',
    route: 'The unit goes to automated reviewing with covering suggested',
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
