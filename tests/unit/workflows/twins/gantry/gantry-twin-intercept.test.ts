import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
// The same list-token check Long Tail runs before it stores an embedded form.
import { formSchemaTokenError } from '@hotmeshio/long-tail/build/shared/form-validation/form-schema-tokens';

import { GANTRY_STATE } from '../../../../../src/modules/constants';
import { GANTRY_FORM, gantryInterceptNote, gantryInterceptOf } from '../../../../../src/workflows/twins/gantry/gantry-form';
import { gantryTwin, type GantryTwinInput } from '../../../../../src/workflows/twins/gantry/gantry-twin';
import { scriptWaits, waitConfig } from '../../../../helpers/wait-script';

vi.mock('@dbos-inc/dbos-sdk', () => ({
  DBOS: { registerWorkflow: vi.fn((fn: unknown) => fn), startWorkflow: vi.fn(() => vi.fn()) },
  Error: { DBOSWorkflowCancelledError: class extends Error {} },
}));
vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities), STEP_ONCE: {} }));
vi.mock('../../../../../src/workflows/twins/twin-restart', () => ({ registerTwin: vi.fn((fn: unknown) => fn) }));
vi.mock('../../../../../src/activities/escalations/needs', () => ({ resolveNeedAs: vi.fn(async () => true) }));

const waits = conditional as unknown as Mock;
const ID = 'twin-gantry-01';
const input: GantryTwinInput = { siteId: 'site-1', fleetId: 'gantry', machineId: 'gantry-01', serialNumber: 'gantry-01', position: 1, moveTimeout: '2m' };

beforeEach(() => {
  waits.mockReset();
});

describe('the gantry form', () => {
  it('passes the list-token check and offers send to servicing', () => {
    expect(formSchemaTokenError(GANTRY_FORM)).toBeNull();
    expect((GANTRY_FORM.properties as any).action['x-lt-options'].map((o: { value: string }) => o.value)).toEqual(['send-to-servicing']);
  });

  it('reads a person’s answer, and leaves a broker’s bind alone', () => {
    expect(gantryInterceptOf({ action: 'send-to-servicing', reason: 'jam' })).toMatchObject({ reason: 'jam' });
    expect(gantryInterceptOf({ needId: 'n-1' })).toBeNull();
    expect(gantryInterceptNote({ action: 'send-to-servicing', reasonDetail: ' belt slipped ', note: 'call maintenance' })).toBe('belt slipped · call maintenance');
  });
});

describe('a person steps in on the gantry', () => {
  it('embeds the form on the waiting row, which reads as a short sentence', async () => {
    scriptWaits(waits, { [`${ID}-1-waiting`]: null });
    await gantryTwin(input);
    const config = waitConfig(waits, `${ID}-1-waiting`);
    expect(config.description).toBe('gantry-01 is waiting');
    expect(config.formSchema).toBe(GANTRY_FORM);
  });

  it('sent to servicing: the servicing row carries the reason and what they wrote', async () => {
    scriptWaits(waits, {
      [`${ID}-1-waiting`]: { action: 'send-to-servicing', reason: 'other', reasonDetail: 'plate stuck in the gripper' },
      [`${ID}-2-${GANTRY_STATE.SERVICING}`]: null,
    });
    await gantryTwin(input);
    const service = waitConfig(waits, `${ID}-2-${GANTRY_STATE.SERVICING}`);
    expect(service.description).toBe('gantry-01 needs servicing: sent-to-servicing:other');
    expect(service.metadata).toMatchObject({ code: 'sent-to-servicing:other' });
    expect(service.envelope).toEqual({ formDefaults: { note: 'plate stuck in the gripper' } });
  });

  it('names the printer and the order on a swap', async () => {
    const stop = { needId: 'n-1', serialNumber: 'PRN-001', machineId: 'p1s-01', position: 1, kind: 'harvest', reload: true, carrierId: 'PL-1', orderId: 'T-8407' };
    scriptWaits(waits, { [`${ID}-1-waiting`]: stop, [`${ID}-2-working-swap`]: null, [`${ID}-3-${GANTRY_STATE.SERVICING}`]: null });
    await gantryTwin(input);
    expect(waitConfig(waits, `${ID}-2-working-swap`).description).toBe('gantry-01 swaps the plate on PRN-001 for T-8407');
  });
});
