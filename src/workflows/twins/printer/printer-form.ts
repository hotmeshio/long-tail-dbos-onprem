import { PRINTER_DEFECTS, PRINTER_SERVICE_REASONS } from '../../../knowledge';
import { OTHER_REASON, PRINTER_ACTION, PRINTER_STATE, type PrinterAction } from '../../../modules/constants';
import type { PrinterState } from './printer-states';

const ACTION_LABEL: Record<PrinterAction, string> = {
  [PRINTER_ACTION.SEND_HOME]: 'Send home',
  [PRINTER_ACTION.PAUSE]: 'Pause for inspection',
};

/** What each action does, by the state the printer is in. */
const HELP: Partial<Record<PrinterState, string>> = {
  [PRINTER_STATE.PRINTING]: [
    'Printer **{{metadata.serialNumber}}** is printing **{{metadata.unitId}}**.',
    '',
    '- **Send home** stops the print, sends the order to print again with your reason, and the printer to servicing.',
    '- **Pause for inspection** holds the print; servicing then resumes it or gives it up.',
  ].join('\n'),
  [PRINTER_STATE.IDLING]: 'Printer **{{metadata.serialNumber}}** is idle. **Send home** takes it out of the pool and sends it to servicing with your reason.',
  [PRINTER_STATE.PLATING]: 'Printer **{{metadata.serialNumber}}** is waiting for a blank plate. **Send home** stops the wait and sends it to servicing with your reason.',
};

function actionsFor(state: PrinterState): PrinterAction[] {
  return state === PRINTER_STATE.PRINTING ? [PRINTER_ACTION.SEND_HOME, PRINTER_ACTION.PAUSE] : [PRINTER_ACTION.SEND_HOME];
}

/**
 * The form a person sees on a printer's row in this state; the twin embeds it
 * on the row. Its reasons and defects are lookups the twin pins each generation.
 */
export function printerFormFor(state: PrinterState): Record<string, unknown> {
  return {
    title: 'Step in',
    required: ['action'],
    'x-lt-help': HELP[state] ?? '',
    'x-lt-order': ['action', 'reason', 'reasonDetail', 'defects', 'layer', 'note'],
    properties: {
      action: {
        type: 'string',
        title: 'Action',
        'x-lt-options': actionsFor(state).map((value) => ({ value, label: ACTION_LABEL[value] })),
      },
      reason: {
        type: 'string',
        title: 'Reason',
        'x-lt-showIf': 'resolver.action',
        'x-lt-options': `lookup.${PRINTER_SERVICE_REASONS.as}.items`,
      },
      reasonDetail: { type: 'string', format: 'textarea', title: 'What you saw', 'x-lt-showIf': `resolver.reason=${OTHER_REASON}` },
      defects: {
        type: 'array',
        title: 'Defects',
        'x-lt-widget': 'pills',
        'x-lt-showIf': 'resolver.action',
        items: { type: 'string' },
        'x-lt-options': `lookup.${PRINTER_DEFECTS.as}.items`,
      },
      layer: { type: 'integer', title: 'Layer', minimum: 0, 'x-lt-showIf': `escalation.subtype=${PRINTER_STATE.PRINTING}` },
      note: { type: 'string', format: 'textarea', title: 'Note' },
    },
  };
}

/** A person's answer from the printer form. */
export interface PrinterIntercept {
  action: PrinterAction;
  reason?: string;
  reasonDetail?: string;
  defects?: string[];
  layer?: number;
  note?: string;
}

/** The answer as a person's intercept, when the wake carries one. */
export function interceptOf(wake: unknown): PrinterIntercept | null {
  const action = (wake as { action?: unknown } | null)?.action;
  return action === PRINTER_ACTION.SEND_HOME || action === PRINTER_ACTION.PAUSE ? (wake as PrinterIntercept) : null;
}

/** What the person said, in one line for the servicing row: detail, defects, layer and note. */
export function interceptNote(answer: PrinterIntercept): string | null {
  const parts = [
    answer.reasonDetail?.trim(),
    answer.defects?.length ? `defects: ${answer.defects.join(', ')}` : null,
    answer.layer != null ? `layer ${answer.layer}` : null,
    answer.note?.trim(),
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}
