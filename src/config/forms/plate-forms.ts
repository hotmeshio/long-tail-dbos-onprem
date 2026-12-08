import { PLATE_OUTCOME, PLATE_OUTCOMES } from '../../floor/plate-request';

const station = {
  type: 'string',
  title: 'Station',
  description: 'The machine id of the station the plate is at, such as edge-01',
  pattern: '^[a-z0-9]+(-[a-z0-9]+)*$',
  'x-lt-pattern-error': 'Lowercase letters, digits and dashes',
} as const;

const plate = {
  type: 'string',
  title: 'Carrier',
  description: 'The carrier id on the plate, as its label reads',
  minLength: 1,
} as const;

/** The Plate In form: a person admits a plate at a station. Its values are a `PlateRequest`. */
export const PLATE_IN_INPUT_SCHEMA = {
  type: 'object',
  'x-lt-layout': 'two-column',
  'x-lt-help': [
    '## Admit a plate by hand',
    '',
    'Plate **{{input.carrierId}}** at **{{input.machineId}}**',
    '',
    'A station sends this itself when it scans a plate at its entry. Send it here to stand in for the station.',
    '',
    'The station claims the order riding the plate from its own queue. The order shows as claimed by that station until Plate Out closes it.',
  ].join('\n'),
  'x-lt-order': ['machineId', 'carrierId'],
  required: ['machineId', 'carrierId'],
  properties: { machineId: station, carrierId: plate },
} as const;

/** The Plate Out form: a person reports the end of a station's work on a plate. Its values are a `PlateRequest`. */
export const PLATE_OUT_INPUT_SCHEMA = {
  type: 'object',
  'x-lt-layout': 'two-column',
  'x-lt-help': [
    '## Finish a plate by hand',
    '',
    'Plate **{{input.carrierId}}** at **{{input.machineId}}**: **{{input.outcome}}**',
    '',
    'A station sends this itself when its work ends. Send it here to stand in for the station.',
    '',
    '| Outcome | What happens to the order |',
    '|---|---|',
    '| Passed | Its need at this station resolves as done and the order moves to its next step |',
    '| Failed | Its need resolves as failed with the reason, and the order decides what to do next |',
    '| Refused | Its need returns to the station queue for another try |',
  ].join('\n'),
  'x-lt-order': ['machineId', 'carrierId', 'outcome', 'failReason'],
  required: ['machineId', 'carrierId', 'outcome'],
  properties: {
    machineId: station,
    carrierId: plate,
    outcome: {
      type: 'string',
      title: 'Outcome',
      enum: PLATE_OUTCOMES,
      'x-lt-options': [
        { value: PLATE_OUTCOME.PASS, label: 'Passed' },
        { value: PLATE_OUTCOME.FAIL, label: 'Failed' },
        { value: PLATE_OUTCOME.REJECTED, label: 'Refused' },
      ],
      default: PLATE_OUTCOME.PASS,
    },
    failReason: {
      type: 'string',
      title: 'Fail reason',
      description: 'The reason code the order records, such as STATION-FAILED',
      'x-lt-showIf': `input.outcome=${PLATE_OUTCOME.FAIL}`,
    },
  },
} as const;
