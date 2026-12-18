import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
// The same list-token check Long Tail runs before it stores an embedded form.
import { formSchemaTokenError } from '@hotmeshio/long-tail/build/shared/form-validation/form-schema-tokens';

import * as handoff from '../../../../../src/activities/machines/handoff';
import * as needs from '../../../../../src/activities/escalations/needs';
import { GANTRY_MOVE, GANTRY_STATE } from '../../../../../src/modules/constants';
import { GANTRY_FORM, gantryInterceptNote, gantryInterceptOf } from '../../../../../src/workflows/twins/gantry/gantry-form';
import { gantryActionId } from '../../../../../src/workflows/twins/gantry/gantry-move';
import { gantryTwin, type GantryTwinInput } from '../../../../../src/workflows/twins/gantry/gantry-twin';
import { scriptWaits as scriptAll, waitConfig } from '../../../../helpers/wait-script';

vi.mock('@dbos-inc/dbos-sdk', () => ({
  DBOS: { registerWorkflow: vi.fn((fn: unknown) => fn), startWorkflow: vi.fn(() => vi.fn()) },
  Error: { DBOSWorkflowCancelledError: class extends Error {} },
}));
vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities), STEP_ONCE: {} }));
vi.mock('../../../../../src/activities/knowledge', () => ({ pinLookups: vi.fn(async (ids: string[]) => Object.fromEntries(ids.map((id) => [id, { version: 1, data: {} }]))) }));
vi.mock('../../../../../src/workflows/twins/twin-restart', () => ({ registerTwin: vi.fn((fn: unknown) => fn) }));
vi.mock('../../../../../src/activities/escalations/needs', () => ({ resolveNeedAs: vi.fn(async () => true), holdNeedAs: vi.fn(async () => true) }));
vi.mock('../../../../../src/activities/machines/handoff', () => ({ openHandoff: vi.fn(async () => ({ id: 'h-1' })), withdrawHandoff: vi.fn(async () => true) }));
vi.mock('../../../../../src/activities/gantry', () => ({ settleNest: vi.fn(async () => ({ restore: null, replace: [], exited: [], strangers: [] })) }));
vi.mock('../../../../../src/activities/machines/fleet', () => ({
  readMachine: vi.fn(async () => ({ machineId: 'm', line: 'line-01', attributes: { cell: 'print', plateType: 'textured-pei' } })),
  changeMachine: vi.fn(async () => ({ ok: true, machine: {} })),
}));


const waits = conditional as unknown as Mock;
const ID = 'twin-gantry-01';
/** The twin asks the gantry for its state as it starts; here the gantry gives no answer. */
const scriptWaits = (mock: Mock, answers: Record<string, unknown>) => scriptAll(mock, { [`${ID}-0-sync`]: false, ...answers });
const input: GantryTwinInput = { siteId: 'site-1', fleetId: 'gantry', machineId: 'gantry-01', serialNumber: 'gantry-01', position: 1, moveTimeout: '2m', plateType: 'textured-pei' };
const UNLOAD_STOP = { needId: 'n-1', serialNumber: 'PRN-001', machineId: 'p1s-01', position: 1, kind: 'harvest', move: GANTRY_MOVE.UNLOAD, carrierId: 'PL-1', unitId: 'T-8407' };

beforeEach(() => {
  waits.mockReset();
  vi.mocked(handoff.openHandoff).mockClear();
  vi.mocked(handoff.withdrawHandoff).mockClear();
  vi.mocked(needs.resolveNeedAs).mockClear();
  vi.mocked(needs.holdNeedAs).mockClear().mockResolvedValue(true);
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
    expect(config.lookups).toEqual([{ domain: 'gantry', key: 'service-reasons', version: 1, as: 'serviceReasons' }]);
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
    expect(service.envelope).toEqual({ formDefaults: { line: 'line-01', cell: 'print', plateType: 'textured-pei', note: 'plate stuck in the gripper' } });
  });

  it('names the printer and the order on an unload, and sends the action as a handoff before it watches', async () => {
    scriptWaits(waits, { [`${ID}-1-waiting`]: UNLOAD_STOP, [`${ID}-2-working-watch`]: null });
    await gantryTwin(input);
    expect(waitConfig(waits, `${ID}-2-working-watch`).description).toBe('gantry-01 unloads the plate from PRN-001 for T-8407');
    const parked = vi.mocked(handoff.openHandoff).mock.calls[0][0] as any;
    expect(parked.metadata).toMatchObject({ jobId: gantryActionId(`${ID}-2-working`), parameters: { action: GANTRY_MOVE.UNLOAD, targetMachineId: 'PRN-001', plateType: 'textured-pei', printerLocation: 'line-01-P01' } });
    expect(waitConfig(waits, `${ID}-2-working-watch`).metadata).toMatchObject({ printer: 'PRN-001', unitId: 'T-8407' });
  });

  it('keeps the printer\'s line and the finished print the broker bound, so schedule_gantry names both', async () => {
    scriptWaits(waits, { [`${ID}-1-waiting`]: { ...UNLOAD_STOP, line: 'line-03', printJobId: 'twin-p1s-01-4-printing' }, [`${ID}-2-working-watch`]: null });
    await gantryTwin(input);
    const parked = vi.mocked(handoff.openHandoff).mock.calls[0][0] as any;
    expect(parked.metadata.parameters).toMatchObject({ printerLocation: 'line-03-P01', printJobId: 'twin-p1s-01-4-printing~T-8407' });
  });
});

describe('the gantry works one action', () => {
  const arrived = (picked: string, placed: string) => ({
    matched: 'on:stage',
    $accumulated: [
      { itemKey: 'started', payload: { kind: 'started', carrierId: picked } },
      { itemKey: 'arrived', payload: { kind: 'arrived', carrierId: picked, detail: { swap: true } } },
      { itemKey: 'stage:placed', payload: { kind: 'stage', stage: 'placed', carrierId: placed, detail: { unloadedCarrierId: picked, result: 'PASS' } } },
    ],
  });

  it('a placed swap keeps the harvest open while its plate is in the nest, holding it with the plates read, and the gantry waits again', async () => {
    scriptWaits(waits, { [`${ID}-1-waiting`]: UNLOAD_STOP, [`${ID}-2-working-watch`]: arrived('PL-1', 'PL-NEW'), [`${ID}-3-waiting`]: null });
    await gantryTwin(input);
    expect(needs.holdNeedAs).toHaveBeenCalledWith('line-controller-site-1-gantry', 'n-1', 24 * 60, {
      inNest: true, actionId: gantryActionId(`${ID}-2-working`), pickedCarrierId: 'PL-1', placedCarrierId: 'PL-NEW', gantry: 'gantry-01',
    });
    expect(needs.resolveNeedAs).not.toHaveBeenCalled();
    expect(handoff.withdrawHandoff).not.toHaveBeenCalled();
    expect(waits).toHaveBeenCalledWith(`${ID}-3-waiting`, expect.anything());
  });

  it('resolves the harvest at once when the gantry can no longer hold it', async () => {
    vi.mocked(needs.holdNeedAs).mockResolvedValue(false);
    scriptWaits(waits, { [`${ID}-1-waiting`]: UNLOAD_STOP, [`${ID}-2-working-watch`]: arrived('PL-1', 'PL-NEW'), [`${ID}-3-waiting`]: null });
    await gantryTwin(input);
    expect(needs.resolveNeedAs).toHaveBeenCalledWith('line-controller-site-1-gantry', 'n-1', { outcome: 'done', carrierId: 'PL-NEW', pickedCarrierId: 'PL-1', gantry: 'gantry-01' });
  });

  it('a withdrawn action fails the need with the gantry reason and sends the gantry to servicing', async () => {
    scriptWaits(waits, {
      [`${ID}-1-waiting`]: UNLOAD_STOP,
      [`${ID}-2-working-watch`]: { matched: 'on:withdrawn', $accumulated: [{ itemKey: 'withdrawn', payload: { kind: 'withdrawn', reason: 'INVALID_PAYLOAD' } }] },
      [`${ID}-3-${GANTRY_STATE.SERVICING}`]: null,
    });
    await gantryTwin(input);
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(expect.any(String), 'n-1', { outcome: 'failed', code: 'INVALID_PAYLOAD', gantry: 'gantry-01' });
    expect(waitConfig(waits, `${ID}-3-${GANTRY_STATE.SERVICING}`).metadata).toMatchObject({ code: 'INVALID_PAYLOAD' });
  });

  it('a bed with no part fails the need and the gantry goes back to waiting', async () => {
    scriptWaits(waits, {
      [`${ID}-1-waiting`]: UNLOAD_STOP,
      [`${ID}-2-working-watch`]: { matched: 'on:withdrawn', $accumulated: [{ itemKey: 'withdrawn', payload: { kind: 'withdrawn', reason: 'no-part-on-bed' } }] },
      [`${ID}-3-waiting`]: null,
    });
    await gantryTwin(input);
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(expect.any(String), 'n-1', { outcome: 'failed', code: 'no-part-on-bed', gantry: 'gantry-01' });
    expect(waits).toHaveBeenCalledWith(`${ID}-3-waiting`, expect.anything());
  });

  it('an alarm during the action fails the need with the alarm code', async () => {
    scriptWaits(waits, {
      [`${ID}-1-waiting`]: UNLOAD_STOP,
      [`${ID}-2-working-watch`]: { matched: 'on:alarm', $accumulated: [{ itemKey: 'alarm:a', payload: { kind: 'alarm', code: 'BAY-OCCUPIED', level: 'critical' } }] },
      [`${ID}-3-${GANTRY_STATE.SERVICING}`]: null,
    });
    await gantryTwin(input);
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(expect.any(String), 'n-1', { outcome: 'failed', code: 'BAY-OCCUPIED', gantry: 'gantry-01' });
    expect(handoff.withdrawHandoff).toHaveBeenCalledWith('h-1');
  });

  it('a warning naming the action fails only that action, and the gantry waits for its next stop', async () => {
    scriptWaits(waits, {
      [`${ID}-1-waiting`]: UNLOAD_STOP,
      [`${ID}-2-working-watch`]: { matched: 'on:alarm', $accumulated: [{ itemKey: 'alarm:a', payload: { kind: 'alarm', code: 'PRINTER-DOOR', level: 'warning' } }] },
      [`${ID}-3-${GANTRY_STATE.WAITING}`]: null,
    });
    await gantryTwin(input);
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(expect.any(String), 'n-1', { outcome: 'failed', code: 'PRINTER-DOOR', gantry: 'gantry-01', atPrinter: true });
  });

  it('an alarm after the pick names the plate it took off the bed', async () => {
    scriptWaits(waits, {
      [`${ID}-1-waiting`]: UNLOAD_STOP,
      [`${ID}-2-working-watch`]: {
        matched: 'on:alarm',
        $accumulated: [
          { itemKey: 'started', payload: { kind: 'started', carrierId: 'PL-1' } },
          { itemKey: 'alarm:a', payload: { kind: 'alarm', code: 'GANTRY-JAM', level: 'critical' } },
        ],
      },
      [`${ID}-3-${GANTRY_STATE.SERVICING}`]: null,
    });
    await gantryTwin(input);
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(expect.any(String), 'n-1', { outcome: 'failed', code: 'GANTRY-JAM', gantry: 'gantry-01', pickedCarrierId: 'PL-1' });
  });

  it('withdraws the action it gave up on before the need is resolved, so no handoff is left open', async () => {
    scriptWaits(waits, {
      [`${ID}-1-waiting`]: UNLOAD_STOP,
      [`${ID}-2-working-watch`]: false,
      [`${ID}-2-working-watch-sync`]: false,
      [`${ID}-2-working-rewatch`]: false,
      [`${ID}-2-working-rewatch-sync`]: false,
      [`${ID}-3-${GANTRY_STATE.SERVICING}`]: null,
    });
    await gantryTwin(input);
    const withdrew = vi.mocked(handoff.withdrawHandoff).mock.invocationCallOrder[0];
    const resolved = vi.mocked(needs.resolveNeedAs).mock.invocationCallOrder[0];
    expect(withdrew).toBeLessThan(resolved);
    expect(handoff.withdrawHandoff).toHaveBeenCalledWith('h-1');
  });
});
