import { PLATE_OUTCOMES } from '../../floor/plate-request';
import { STATION_STATUS } from '../../modules/constants';

const station = {
  type: 'string',
  title: 'Station',
  description: 'The machine id of the station the plate is at, such as edge-01',
  pattern: '^[a-z0-9]+(-[a-z0-9]+)*$',
  'x-lt-pattern-error': 'Lowercase letters, digits and dashes',
} as const;

const plate = {
  type: 'string',
  title: 'Plate',
  description: 'The serial on the plate, as its label reads',
  minLength: 1,
} as const;

/** The Plate In form: a person admits a plate at a station. Its values are a `PlateRequest`. */
export const PLATE_IN_INPUT_SCHEMA = {
  type: 'object',
  'x-lt-layout': 'two-column',
  'x-lt-help': [
    '## Admit a plate by hand',
    '',
    'Plate **{{input.plateSerial}}** at **{{input.machineId}}**',
    '',
    'A station sends this itself when it scans a plate at its entry. Send it here to stand in for the station.',
    '',
    'The station claims the order riding the plate from its own queue. The order shows as claimed by that station until Plate Out closes it.',
  ].join('\n'),
  'x-lt-order': ['machineId', 'plateSerial'],
  required: ['machineId', 'plateSerial'],
  properties: { machineId: station, plateSerial: plate },
} as const;

/** The Plate Out form: a person reports the end of a station's work on a plate. Its values are a `PlateRequest`. */
export const PLATE_OUT_INPUT_SCHEMA = {
  type: 'object',
  'x-lt-layout': 'two-column',
  'x-lt-help': [
    '## Finish a plate by hand',
    '',
    'Plate **{{input.plateSerial}}** at **{{input.machineId}}**: **{{input.outcome}}**',
    '',
    'A station sends this itself when its work ends. Send it here to stand in for the station.',
    '',
    '| Outcome | What happens to the order |',
    '|---|---|',
    '| Passed | Its need at this station resolves as done and the order moves to its next step |',
    '| Failed | Its need resolves as failed with the reason, and the order decides what to do next |',
    '| Refused | Its need returns to the station queue for another try |',
  ].join('\n'),
  'x-lt-order': ['machineId', 'plateSerial', 'outcome', 'failReason'],
  required: ['machineId', 'plateSerial', 'outcome'],
  properties: {
    machineId: station,
    plateSerial: plate,
    outcome: {
      type: 'string',
      title: 'Outcome',
      enum: PLATE_OUTCOMES,
      'x-lt-options': [
        { value: STATION_STATUS.PASS, label: 'Passed' },
        { value: STATION_STATUS.FAIL, label: 'Failed' },
        { value: STATION_STATUS.REJECTED, label: 'Refused' },
      ],
      default: STATION_STATUS.PASS,
    },
    failReason: {
      type: 'string',
      title: 'Fail reason',
      description: 'The reason code the order records, such as STATION-FAILED',
      'x-lt-showIf': `input.outcome=${STATION_STATUS.FAIL}`,
    },
  },
} as const;
