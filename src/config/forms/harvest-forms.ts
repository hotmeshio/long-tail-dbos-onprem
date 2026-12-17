import { PRINTER_SERVICE_REASONS, PRINT_FAILS } from '../../knowledge';
import { ESCALATION_STATUS, ROLE } from '../../modules/constants';
import { BAG, FRAME_VERDICT, PRINTER_VERDICT } from '../../modules/manual-line';

/**
 * The manual line's harvest. One person harvests a set in one walk:
 *
 * - The start (`batch-harvesting`, phase 1) parks once every frame of the set
 *   is printed. Claiming it from the list submits it, which claims every frame
 *   for that person, prints the bag label on the set's first harvest, and opens
 *   the walk.
 * - The walk (`batch-harvesting`, phase 2) lists the person's frames. Each one
 *   is bagged in place, or opened for the full verdict, and the walk closes
 *   itself when the last frame is answered.
 * - Each frame (`print-harvesting`) is a row its printer parks when the print
 *   ends: whether the frame is good, and whether the printer keeps printing.
 */

const SECTION = { DECIDE: 'Harvest and decide', PRINTER: 'The printer', SIGN_OFF: 'Sign-off' } as const;

/** A block of text, shown while its conditions hold. */
const notice = (text: string, section: string, showIf?: string) => ({
  type: 'string',
  readOnly: true,
  'x-lt-widget': 'markdown',
  default: text,
  'x-lt-span': 2,
  'x-lt-section': section,
  ...(showIf ? { 'x-lt-showIf': showIf } : {}),
});

/** A frame's harvest: the frame and its printer, each decided on its own. A bad frame prints again; a printer sent for repair goes to print servicing. */
export const PRINT_HARVEST_FORM = {
  title: 'Harvest this frame',
  'x-lt-layout': 'two-column',
  'x-lt-labels': { cancel: false },
  'x-lt-help': [
    '### Harvest this frame',
    '',
    '1. Take **{{metadata.unitId}}** off **{{metadata.serialNumber}}**.',
    '2. Put a good frame in bag **{{metadata.salesOrderId}}**.',
    '3. Say whether the frame is good and whether the printer keeps printing.',
    '',
    'A bad frame prints again with the others the walk turns down. If the printer itself has a problem, send it for repair and say why.',
  ].join('\n'),
  'x-lt-order': ['steps', 'frame', 'failReason', 'printer', 'repairReason', 'note'],
  required: ['frame', 'failReason', 'printer', 'repairReason'],
  properties: {
    steps: notice(['1. Take the frame off its printer.', '2. Bag it if it is good.', '3. Set your verdict below.'].join('\n'), SECTION.DECIDE),
    frame: {
      type: 'string',
      title: 'The frame',
      default: FRAME_VERDICT.GOOD,
      'x-lt-options': [{ value: FRAME_VERDICT.GOOD, label: 'The frame is good' }, { value: FRAME_VERDICT.BAD, label: 'The frame is bad' }],
      'x-lt-span': 2,
      'x-lt-section': SECTION.DECIDE,
      description: 'Good goes in the bag; bad prints again.',
    },
    failReason: {
      type: 'string',
      title: 'Why is it bad',
      'x-lt-options': `lookup.${PRINT_FAILS.as}.items`,
      'x-lt-span': 2,
      'x-lt-section': SECTION.DECIDE,
      'x-lt-showIf': `resolver.frame=${FRAME_VERDICT.BAD}`,
    },
    printer: {
      type: 'string',
      title: 'The printer',
      default: PRINTER_VERDICT.KEEP,
      'x-lt-options': [{ value: PRINTER_VERDICT.KEEP, label: 'Keep printing' }, { value: PRINTER_VERDICT.REPAIR, label: 'Send for repair' }],
      'x-lt-span': 2,
      'x-lt-section': SECTION.PRINTER,
      description: 'Decided apart from the frame.',
    },
    repairReason: {
      type: 'string',
      title: 'What is wrong with the printer',
      'x-lt-options': `lookup.${PRINTER_SERVICE_REASONS.as}.items`,
      'x-lt-span': 2,
      'x-lt-section': SECTION.PRINTER,
      'x-lt-showIf': `resolver.printer=${PRINTER_VERDICT.REPAIR}`,
    },
    note: { type: 'string', format: 'textarea', title: 'Note', maxLength: 500, 'x-lt-span': 2, 'x-lt-section': SECTION.SIGN_OFF },
  },
};

/** The start: claiming it from the list submits it, and the walk opens. */
export const BATCH_HARVEST_START_FORM = {
  title: 'Start this harvest',
  'x-lt-layout': 'two-column',
  'x-lt-submit-on-claim': true,
  'x-lt-labels': { claim: 'Start harvesting', submit: 'Start harvesting' },
  'x-lt-transition': true,
  'x-lt-transition-message': '**The frames are yours.**\n\nOpening your harvest…',
  'x-lt-transition-max-wait-seconds': 20,
  'x-lt-help': [
    '### Start this harvest',
    '',
    'Starting claims every frame of **{{metadata.salesOrderId}}** in your name and opens your harvest.',
    '',
    'The walk closes when the last frame is answered; the set then goes on, or its bad frames print again.',
  ].join('\n'),
  'x-lt-order': ['frameCount', 'newBag', 'existingBag'],
  properties: {
    frameCount: { type: 'number', title: 'Frames to harvest', readOnly: true, 'x-lt-span': 2, 'x-lt-section': '1. Start the harvest' },
    newBag: notice('**A new bag.** Starting prints the bag label at the label printer by printing.', '1. Start the harvest', `metadata.bag=${BAG.NEW}`),
    existingBag: notice('**Frames printed again.** They go in the bag waiting by printing. No new label prints.', '1. Start the harvest', `metadata.bag=${BAG.EXISTING}`),
  },
};

/** The frames of this set still waiting on the person walking it. The list and the guard read the same query, so they always agree. */
const MY_FRAMES = {
  role: ROLE.PRINT_HARVESTING,
  status: ESCALATION_STATUS.PENDING,
  facets: { salesOrderId: '{{metadata.salesOrderId}}' },
  assigned: 'me',
};

/** The walk: the bag, then every frame bagged in place or opened for its verdict. It closes itself when the last frame is answered. */
export const BATCH_HARVEST_WALK_FORM = {
  title: 'Harvest the set',
  'x-lt-layout': 'two-column',
  'x-lt-transition-done': `/escalations/available?role=${ROLE.BATCH_HARVESTING}`,
  'x-lt-submit-guard': {
    query: MY_FRAMES,
    mustBeEmpty: true,
    message: '{{count}} frame(s) still to harvest. Answer each one before closing.',
    autoResolveWhenEmpty: true,
  },
  'x-lt-help': [
    '### Harvest the set',
    '',
    'Bag each frame as you take it off: **Bagged ✓** works right on its row. Open a frame to turn it down or send its printer for repair.',
    '',
    'When the last frame is answered the harvest closes on its own.',
  ].join('\n'),
  'x-lt-order': ['newBag', 'existingBag', 'steps', 'myFrames'],
  properties: {
    newBag: notice('Take the bag label from the label printer by printing and stick it on a fresh bag.', '1. Get the bag', `metadata.bag=${BAG.NEW}`),
    existingBag: notice('Take the bag waiting by printing. These frames go in with the good ones already there.', '1. Get the bag', `metadata.bag=${BAG.EXISTING}`),
    steps: notice(['1. Take the frame off its printer.', '2. Bag it if it is good.', '3. Click **Bagged ✓**, or open the frame to turn it down.'].join('\n'), '2. Harvest each frame'),
    // Not `frames`: the form prefills from the row's metadata, where `frames` is the list of unit ids.
    myFrames: {
      type: 'string',
      readOnly: true,
      title: 'Your frames',
      'x-lt-widget': 'escalation-list',
      'x-lt-query': { ...MY_FRAMES, limit: 20 },
      'x-lt-columns': [
        { label: 'Frame', value: '{{metadata.unitId}}' },
        { label: 'Printer', value: '{{metadata.serialNumber}}' },
        { label: 'Print', value: '{{metadata.attempt}}' },
        { label: 'Waiting', value: '{{escalation.created_at}}', format: 'age' },
      ],
      'x-lt-actions': [
        {
          label: 'Bagged ✓',
          resolverPayload: { frame: FRAME_VERDICT.GOOD, printer: PRINTER_VERDICT.KEEP },
          confirm: 'Bag {{metadata.unitId}} from {{metadata.serialNumber}}?',
        },
      ],
      'x-lt-span': 2,
      'x-lt-section': '2. Harvest each frame',
    },
  },
};
