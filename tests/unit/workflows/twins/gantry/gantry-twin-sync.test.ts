import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as gantry from '../../../../../src/activities/gantry';
import * as needs from '../../../../../src/activities/escalations/needs';
import { GANTRY_FAIL, GANTRY_MOVE, GANTRY_STATE, ROLE } from '../../../../../src/modules/constants';
import { MESSAGE, NEST_CONTENT } from '../../../../../src/fleets/spec/protocol';
import { gantryActionId } from '../../../../../src/workflows/twins/gantry/gantry-move';
import { gantryTwin, type GantryTwinInput } from '../../../../../src/workflows/twins/gantry/gantry-twin';
import { scriptWaits, waitConfig, waitKeys } from '../../../../helpers/wait-script';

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
const ACTION = gantryActionId(`${ID}-2-working`);
const input: GantryTwinInput = { siteId: 'site-1', fleetId: 'gantry', machineId: 'gantry-01', serialNumber: 'gantry-01', position: 1, moveTimeout: '2m', plateType: 'textured-pei', sync: true };
const STOP = { needId: 'n-1', serialNumber: 'PRN-001', machineId: 'p1s-01', position: 1, kind: 'harvest', move: GANTRY_MOVE.UNLOAD, carrierId: 'PL-1', unitId: 'T-8407' };
const AT = { siteId: 'site-1', fleetId: 'gantry', machineId: 'gantry-01' };
const answered = (state: Record<string, unknown>) => ({ accepted: true, data: { state_known: true, current_action: null, queued_actions: [], nest: [], ...state } });
const inNest = (actionId: string) => answered({ nest: [{ slot: 1, content: NEST_CONTENT.PRINTED, carrier_id: 'PL-1', action_id: actionId }] });

beforeEach(() => {
  waits.mockReset();
  vi.mocked(gantry.settleNest).mockClear();
  vi.mocked(needs.resolveNeedAs).mockClear();
  vi.mocked(needs.holdNeedAs).mockClear();
});

describe('the gantry twin syncs with what the gantry holds', () => {
  it('asks the gantry for its state as it starts, as a command row, and reconciles the nest with the answer', async () => {
    const state = answered({ state_known: false });
    scriptWaits(waits, { [`${ID}-0-sync`]: state, [`${ID}-1-waiting`]: null });
    await gantryTwin(input);
    const asked = waitConfig(waits, `${ID}-0-sync`);
    expect(asked).toMatchObject({ role: ROLE.GANTRY, type: 'machine-command', signalKey: `${ID}-0-sync` });
    expect(asked.metadata).toMatchObject({ machineId: 'gantry-01', op: MESSAGE.REQUEST_GANTRY_STATE });
    expect(gantry.settleNest).toHaveBeenCalledWith(AT, state.data);
  });

  it('skips the ask on a run replayed from before it, so its recorded steps line up', async () => {
    scriptWaits(waits, { [`${ID}-1-waiting`]: null });
    await gantryTwin({ ...input, sync: undefined });
    expect(waitKeys(waits)).toEqual([`${ID}-1-waiting`]);
  });

  it('carries on when the gantry gives no answer, and reconciles nothing', async () => {
    scriptWaits(waits, { [`${ID}-0-sync`]: false, [`${ID}-1-waiting`]: null });
    await gantryTwin(input);
    expect(gantry.settleNest).not.toHaveBeenCalled();
  });

  it('asks again when the gantry comes back online', async () => {
    scriptWaits(waits, {
      [`${ID}-0-sync`]: false,
      [`${ID}-1-waiting`]: { matched: 'is:presence=offline' },
      [`${ID}-2-offline`]: { matched: 'is:presence=online' },
      [`${ID}-2-offline-sync`]: answered({}),
      [`${ID}-3-waiting`]: null,
    });
    await gantryTwin(input);
    expect(waitKeys(waits)).toContain(`${ID}-2-offline-sync`);
    expect(gantry.settleNest).toHaveBeenCalledTimes(1);
  });
});

describe('an action the watch lost track of', () => {
  const lost = (answers: Record<string, unknown>) => scriptWaits(waits, { [`${ID}-0-sync`]: false, [`${ID}-1-waiting`]: STOP, [`${ID}-2-working-watch`]: false, ...answers });

  it('is unloaded when its plate is in the nest: the harvest is held for the plate taken, the seated plate unknown, and the gantry waits', async () => {
    lost({ [`${ID}-2-working-watch-sync`]: inNest(ACTION), [`${ID}-3-${GANTRY_STATE.WAITING}`]: null });
    await gantryTwin(input);
    expect(needs.holdNeedAs).toHaveBeenCalledWith(expect.any(String), 'n-1', 24 * 60, expect.objectContaining({ pickedCarrierId: 'PL-1', placedCarrierId: null }));
    expect(needs.resolveNeedAs).not.toHaveBeenCalled();
  });

  it('is watched once more while the gantry still has it queued', async () => {
    lost({
      [`${ID}-2-working-watch-sync`]: answered({ queued_actions: [ACTION] }),
      [`${ID}-2-working-rewatch`]: { matched: 'on:stage', $accumulated: [{ itemKey: 'stage:placed', payload: { kind: 'stage', stage: 'placed', carrierId: 'PL-NEW', detail: { unloadedCarrierId: 'PL-1' } } }] },
      [`${ID}-3-${GANTRY_STATE.WAITING}`]: null,
    });
    await gantryTwin(input);
    expect(needs.holdNeedAs).toHaveBeenCalledWith(expect.any(String), 'n-1', 24 * 60, expect.objectContaining({ pickedCarrierId: 'PL-1', placedCarrierId: 'PL-NEW' }));
  });

  it('is lost when the gantry never took it: the printer asks again and the gantry stays sound', async () => {
    lost({ [`${ID}-2-working-watch-sync`]: answered({}), [`${ID}-3-${GANTRY_STATE.WAITING}`]: null });
    await gantryTwin(input);
    expect(needs.resolveNeedAs).toHaveBeenCalledWith(expect.any(String), 'n-1', { outcome: 'failed', code: GANTRY_FAIL.ACTION_LOST, gantry: 'gantry-01' });
    expect(waitKeys(waits)).toContain(`${ID}-3-${GANTRY_STATE.WAITING}`);
  });
});
