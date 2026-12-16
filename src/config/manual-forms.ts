import { ROLE } from '../modules/constants';
import { MANUAL_STATIONS, MANUAL_STEP, SET_OUTCOME, sendBackSteps, type ManualStation, type ManualStep } from '../modules/manual-line';

/**
 * The manual line's forms. Every row is one set: the frames of one sales
 * order in one bag. A person scans the bag to open its row, works every frame,
 * and closes the row for the whole set.
 */

const STEP_LABEL: Record<string, string> = {
  [MANUAL_STEP.PRINTING]: 'Print again',
  [ROLE.GLUING]: 'Gluing',
  [ROLE.TRIMMING]: 'Trimming',
  [ROLE.QUALITY_INSPECTING]: 'Quality inspecting',
};

const option = (step: ManualStep) => ({ value: step, label: STEP_LABEL[step] ?? step });

const note = { type: 'string', format: 'textarea', title: 'Note' };

/** A block of text shown while a condition holds. */
const notice = (text: string, showIf: string) => ({ type: 'string', readOnly: true, 'x-lt-widget': 'markdown', default: text, 'x-lt-span': 2, 'x-lt-showIf': showIf });

/** Frames of the set to print again, from the row's own list of frames. */
const framesToPrint = (showIf: string) => ({
  type: 'array',
  title: 'Frames to print again',
  description: 'Leave empty to print every frame again',
  items: { type: 'string' },
  'x-lt-options': 'envelope.frames',
  'x-lt-showIf': showIf,
});

/**
 * The harvest: every frame of the set is printed, so the harvester picks them
 * all at once. The first harvest starts a bag from the label by printing; a
 * reprint's harvest adds to the bag already hanging there.
 */
export const HARVEST_FORM = {
  title: 'Harvest the set',
  'x-lt-help': 'Pick every frame of **{{metadata.salesOrderId}}** off its printer on {{metadata.line}} and put the good ones in its bag. A frame that failed prints again, and the bag waits by printing for it.',
  'x-lt-order': ['newBag', 'existingBag', 'failed', 'failReason', 'repair', 'repairReason', 'note'],
  properties: {
    newBag: notice('**A new bag.** Take the bag label from the label printer by printing and stick it on a fresh bag.', 'metadata.bag=new'),
    existingBag: notice('**The bag is waiting.** Grab the bag already hanging by printing and add these frames to it.', 'metadata.bag=existing'),
    failed: {
      type: 'array',
      title: 'Frames that failed',
      description: 'Leave empty when every frame is good',
      items: { type: 'string' },
      'x-lt-options': 'envelope.frames',
    },
    failReason: { type: 'string', title: 'Why they failed', 'x-lt-options': 'lookup.printFails.items', 'x-lt-showIf': 'resolver.failed' },
    repair: {
      type: 'array',
      title: 'Printers to send for repair',
      description: 'Leave empty to keep every printer printing',
      items: { type: 'string' },
      'x-lt-options': 'envelope.printers',
    },
    repairReason: { type: 'string', title: 'What is wrong with them', 'x-lt-options': 'lookup.printFails.items', 'x-lt-showIf': 'resolver.repair' },
    note,
  },
};

/** A station's form: tick every check when the set is done, or send the set back to an earlier step. */
export function stationForm(station: ManualStation) {
  const done = `resolver.outcome=${SET_OUTCOME.DONE}`;
  const problem = `resolver.outcome=${SET_OUTCOME.PROBLEM}`;
  return {
    title: `${STEP_LABEL[station]}: the whole set`,
    required: ['outcome'],
    'x-lt-help': 'Scan bag **{{metadata.salesOrderId}}** and work all {{metadata.unitCount}} frames. Tick every check when the set is done, or report a problem and send the set back.',
    'x-lt-order': ['outcome', 'checks', 'reason', 'sendBackTo', 'frames', 'note'],
    properties: {
      outcome: {
        type: 'string',
        title: 'Outcome',
        'x-lt-options': [{ value: SET_OUTCOME.DONE, label: 'Work complete' }, { value: SET_OUTCOME.PROBLEM, label: 'Report a problem' }],
      },
      checks: { type: 'object', title: 'Checks', 'x-lt-widget': 'checklist', 'x-lt-source': 'lookup.checks.items', 'x-lt-require-all': true, 'x-lt-showIf': done },
      reason: { type: 'string', title: 'What is wrong', 'x-lt-options': 'lookup.reasons.items', 'x-lt-showIf': problem },
      sendBackTo: { type: 'string', title: 'Send the set back to', 'x-lt-options': sendBackSteps(station).map(option), 'x-lt-showIf': problem },
      frames: framesToPrint(`resolver.sendBackTo=${MANUAL_STEP.PRINTING}`),
      note,
    },
  };
}

/** Manual reviewing: where a stopped set goes next. The whole set moves; printing prints only the frames picked. */
export const MANUAL_REVIEW_FORM = {
  title: 'Decide the next step',
  required: ['next'],
  'x-lt-help': 'Bag **{{metadata.salesOrderId}}** stopped at {{metadata.stoppedAt}}: {{metadata.reason}}. The whole set goes where you send it.',
  'x-lt-order': ['next', 'frames', 'note'],
  properties: {
    next: { type: 'string', title: 'Next step', 'x-lt-options': [MANUAL_STEP.PRINTING, ...MANUAL_STATIONS].map(option) },
    frames: framesToPrint(`resolver.next=${MANUAL_STEP.PRINTING}`),
    note,
  },
};
