import { GLUE, GLUE_POT_LIFE_HOURS } from '../../modules/constants';

/** The Register Liner form: the glue prep station registers one liner of mixed glue. Its values are a `LinerRequest`. */
export const REGISTER_LINER_INPUT_SCHEMA = {
  type: 'object',
  'x-lt-layout': 'two-column',
  'x-lt-help': [
    '## Register a liner of glue',
    '',
    'Liner **{{input.linerId}}** from batch **{{input.lotNumber}}**',
    '',
    'Scan the liner and the lots of the parts mixed into it. A station that scans this liner into a bay is told the batch and how long it stays good;',
    `an unregistered or expired liner is turned away. Without an expiry, mixed glue is good for ${GLUE_POT_LIFE_HOURS} hours from when it was mixed.`,
  ].join('\n'),
  'x-lt-order': ['linerId', 'lotNumber', 'components', 'mixedAt', 'validUntil', 'quantity', 'unitOfMeasure', 'materialId'],
  required: ['linerId', 'lotNumber'],
  properties: {
    linerId: { type: 'string', title: 'Liner', description: 'The barcode on the liner, such as L17', minLength: 1 },
    lotNumber: { type: 'string', title: 'Batch', description: 'The batch the mixed glue is recorded under, such as B4', minLength: 1 },
    components: { type: 'array', title: 'Parts mixed', description: 'The lot of each part of the glue', items: { type: 'string' } },
    mixedAt: { type: 'string', format: 'date-time', title: 'Mixed at', description: 'When the parts were mixed; now when left blank' },
    validUntil: { type: 'string', format: 'date-time', title: 'Good until', description: 'Leave blank to use the pot life' },
    quantity: { type: 'number', title: 'Quantity', minimum: 0 },
    unitOfMeasure: { type: 'string', title: 'Unit', default: GLUE.UNIT },
    materialId: { type: 'string', title: 'Material', default: GLUE.MATERIAL },
  },
} as const;
