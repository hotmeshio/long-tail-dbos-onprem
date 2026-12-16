import { GANTRY_SERVICE_REASONS } from '../../../knowledge';
import { GANTRY_ACTION, OTHER_REASON } from '../../../modules/constants';

/** The form a person sees on the gantry's waiting row; the twin embeds it on the row. Its reasons are a lookup the twin pins each generation. */
export const GANTRY_FORM: Record<string, unknown> = {
  title: 'Step in',
  required: ['action'],
  'x-lt-help': [
    'The gantry **{{metadata.serialNumber}}** is waiting for the next printer to visit.',
    '',
    '**Send to servicing** takes it off the floor with your reason. Printers wait for it until a person signs it back.',
  ].join('\n'),
  'x-lt-order': ['action', 'reason', 'reasonDetail', 'note'],
  properties: {
    action: {
      type: 'string',
      title: 'Action',
      'x-lt-options': [{ value: GANTRY_ACTION.SEND_TO_SERVICING, label: 'Send to servicing' }],
    },
    reason: {
      type: 'string',
      title: 'Reason',
      'x-lt-showIf': 'resolver.action',
      'x-lt-options': `lookup.${GANTRY_SERVICE_REASONS.as}.items`,
    },
    reasonDetail: { type: 'string', format: 'textarea', title: 'What you saw', 'x-lt-showIf': `resolver.reason=${OTHER_REASON}` },
    note: { type: 'string', format: 'textarea', title: 'Note' },
  },
};

/** A person's answer from the gantry form. */
export interface GantryIntercept {
  action: typeof GANTRY_ACTION.SEND_TO_SERVICING;
  reason?: string;
  reasonDetail?: string;
  note?: string;
}

/** The answer as a person's intercept, when the wake carries one. */
export function gantryInterceptOf(wake: unknown): GantryIntercept | null {
  return (wake as { action?: unknown } | null)?.action === GANTRY_ACTION.SEND_TO_SERVICING ? (wake as GantryIntercept) : null;
}

/** What the person said, in one line for the servicing row. */
export function gantryInterceptNote(answer: GantryIntercept): string | null {
  const parts = [answer.reasonDetail?.trim(), answer.note?.trim()].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}
