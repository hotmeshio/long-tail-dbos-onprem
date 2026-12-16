import { MANUAL_ROUTE, PRINTER_SERVICE_REASONS, PRINT_FAILS } from '../knowledge';
import { MANUAL_STEP, SET_OUTCOME, type ManualStation } from '../modules/manual-line';

/**
 * The manual line's forms. Every row is one set: the frames of one sales
 * order in one bag. A person scans the bag to open its row, works every frame,
 * and closes the row for the whole set.
 *
 * Each list a form offers is read from a source:
 * - `lookup.*`: a list the site declares (`src/knowledge`), at the edition the set pinned
 * - `envelope.*`: what the row was opened with, such as the set's own frames
 * - inline: only the values the workflow branches on, such as an outcome
 */

const ROUTE = `lookup.${MANUAL_ROUTE.as}`;
const note = { type: 'string', format: 'textarea', title: 'Note' };

/** A block of text shown while a condition holds. */
const notice = (text: string, showIf: string) => ({ type: 'string', readOnly: true, 'x-lt-widget': 'markdown', default: text, 'x-lt-span': 2, 'x-lt-showIf': showIf });

/** A step's checklist from the edition the set pinned. Every item starts ticked: the person unticks what is wrong. */
const standardChecks = (showIf?: string) => ({
  type: 'object',
  title: 'Checks',
  'x-lt-widget': 'checklist',
  'x-lt-source': 'lookup.checks.items',
  'x-lt-default-checked': true,
  'x-lt-require-all': true,
  ...(showIf ? { 'x-lt-showIf': showIf } : {}),
});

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
  required: ['checks', 'failReason', 'repairReason'],
  'x-lt-order': ['newBag', 'existingBag', 'checks', 'failed', 'failReason', 'repair', 'repairReason', 'note'],
  properties: {
    newBag: notice('**A new bag.** Take the bag label from the label printer by printing and stick it on a fresh bag.', 'metadata.bag=new'),
    existingBag: notice('**The bag is waiting.** Grab the bag already hanging by printing and add these frames to it.', 'metadata.bag=existing'),
    checks: standardChecks(),
    failed: {
      type: 'array',
      title: 'Frames that failed',
      description: 'Leave empty when every frame is good',
      items: { type: 'string' },
      'x-lt-options': 'envelope.frames',
    },
    failReason: { type: 'string', title: 'Why they failed', 'x-lt-options': `lookup.${PRINT_FAILS.as}.items`, 'x-lt-showIf': 'resolver.failed' },
    repair: {
      type: 'array',
      title: 'Printers to send for repair',
      description: 'Leave empty to keep every printer printing',
      items: { type: 'string' },
      'x-lt-options': 'envelope.printers',
    },
    repairReason: { type: 'string', title: 'What is wrong with them', 'x-lt-options': `lookup.${PRINTER_SERVICE_REASONS.as}.items`, 'x-lt-showIf': 'resolver.repair' },
    note,
  },
};

/**
 * A station's form for the whole set. Work complete confirms the station's
 * standard checklist, ticked to start, and the add-ons the row's orders carry,
 * which the person ticks one by one. Report a problem names what is wrong and
 * the step the set goes back to, from the route the set pinned. A field is
 * required only while it shows.
 */
export function stationForm(station: ManualStation) {
  const working = `resolver.outcome!=${SET_OUTCOME.PROBLEM}`;
  const problem = `resolver.outcome=${SET_OUTCOME.PROBLEM}`;
  return {
    title: 'Work the whole set',
    required: ['outcome', 'checks', 'reason', 'sendBackTo'],
    'x-lt-help': 'Scan bag **{{metadata.salesOrderId}}** and work all {{metadata.unitCount}} frames. Confirm the checks when the set is done, or report a problem and send the set back.',
    'x-lt-order': ['outcome', 'checks', 'addonChecks', 'reason', 'sendBackTo', 'frames', 'note'],
    properties: {
      outcome: {
        type: 'string',
        title: 'Decision',
        default: SET_OUTCOME.DONE,
        'x-lt-options': [{ value: SET_OUTCOME.DONE, label: 'Work complete' }, { value: SET_OUTCOME.PROBLEM, label: 'Report a problem' }],
      },
      checks: standardChecks(working),
      addonChecks: {
        type: 'object',
        title: 'Add-ons',
        description: 'Check each add-on these orders carry, on every frame',
        'x-lt-widget': 'checklist',
        'x-lt-source': 'envelope.addonChecks',
        'x-lt-require-all': true,
        'x-lt-showIf': [working, 'envelope.addonChecks[0].id'],
      },
      reason: { type: 'string', title: 'What is wrong', 'x-lt-options': 'lookup.reasons.items', 'x-lt-showIf': problem },
      sendBackTo: { type: 'string', title: 'Send the set back to', 'x-lt-options': `${ROUTE}.sendBack.${station}`, 'x-lt-showIf': problem },
      frames: framesToPrint(`resolver.sendBackTo=${MANUAL_STEP.PRINTING}`),
      note,
    },
  };
}

/** Manual reviewing: where a stopped set goes next, from the route the set pinned. The whole set moves; printing prints only the frames picked. */
export const MANUAL_REVIEW_FORM = {
  title: 'Decide the next step',
  required: ['next'],
  'x-lt-help': 'Bag **{{metadata.salesOrderId}}** stopped at {{metadata.stoppedAt}}: {{metadata.reason}}. The whole set goes where you send it.',
  'x-lt-order': ['next', 'frames', 'note'],
  properties: {
    next: { type: 'string', title: 'Next step', 'x-lt-options': `${ROUTE}.steps` },
    frames: framesToPrint(`resolver.next=${MANUAL_STEP.PRINTING}`),
    note,
  },
};
