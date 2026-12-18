import { afterEach, describe, expect, it, vi } from 'vitest';

import { COMMUNICATION, GANTRY_MODE, MESSAGE, NEST_CONTENT, STATUS_REASON } from '../../../../src/fleets/spec';
import { AREA, GANTRY_FAULT } from '../../../../src/trials';
import { keysOf, specKeysOf } from '../../../fixtures/spec-keys';
import { makeGantryHarness as rig } from '../../../helpers/gantry-harness';
import { programsOf, striking } from '../../../helpers/trial-program';

afterEach(() => vi.restoreAllMocks());

const printed = (state: Record<string, any>) => state.nest.filter((slot: Record<string, any>) => slot.content === NEST_CONTENT.PRINTED);
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

describe('MockGantry: its state', () => {
  it('answers request_gantry_state with each slot of its nest, naming the action and print of each printed plate', async () => {
    const h = await rig();
    const sent = [h.sendMove({ printer: 'PRN-001', unitId: 'U-1', carrierId: 'PL-1' }, 'c-1'), h.sendMove({ printer: 'PRN-002', unitId: 'U-2', carrierId: 'PL-2' }, 'c-2')];
    await h.settle();
    const ask = h.request(MESSAGE.REQUEST_GANTRY_STATE);
    await h.settle();
    const answer = h.states().at(-1)!;
    expect(keysOf(answer)).toEqual(specKeysOf(MESSAGE.GANTRY_STATE));
    expect(answer).toMatchObject({
      responding_to_uuid: ask.message_id, state_known: true, mode: GANTRY_MODE.IDLE, current_action: null, queued_actions: [], gripper_carrier_id: null, nest_capacity: 6,
    });
    const plates = printed(answer).map((slot: Record<string, any>) => [slot.carrier_id, slot.action_id, slot.product_id]);
    expect(plates).toHaveLength(2);
    expect(plates).toEqual(expect.arrayContaining([['PL-1', sent[0].action_id, 'U-1'], ['PL-2', sent[1].action_id, 'U-2']]));
    expect(answer.nest.filter((slot: Record<string, any>) => slot.content === NEST_CONTENT.BLANK)).toHaveLength(3);
  });

  it('names the action under way and those queued behind it', async () => {
    const h = await rig({ cycleMs: 40 });
    const sent = [1, 2, 3].map((n) => h.sendMove({ printer: `PRN-00${n}`, unitId: `U-${n}`, carrierId: `PL-${n}` }, `c-${n}`));
    h.request(MESSAGE.REQUEST_GANTRY_STATE);
    await wait(5);
    expect(h.states().at(-1)).toMatchObject({
      mode: GANTRY_MODE.WORKING,
      current_action: expect.objectContaining({ action_id: sent[0].action_id, action_type: 'unload' }),
      queued_actions: [sent[1].action_id, sent[2].action_id],
    });
    await h.settle();
  });
});

describe('MockGantry: a restart that forgets its nest', () => {
  it('comes back saying it does not know its plates, holds them until the site restores them, then names each as it leaves', async () => {
    const h = await rig({ forgetOnRestart: true, releaseIdleMs: 60 });
    const sent = [1, 2].map((n) => h.sendMove({ printer: `PRN-00${n}`, unitId: `U-${n}`, carrierId: `PL-${n}` }, `c-${n}`));
    await h.settle();
    await h.gantry.stop();
    await h.gantry.start();
    const birth = h.states().at(-1)!;
    expect(birth).toMatchObject({ state_known: false, responding_to_uuid: null });
    expect(printed(birth).map((slot: Record<string, any>) => slot.carrier_id)).toEqual([null, null]);
    await wait(80);
    expect(h.events(MESSAGE.PRODUCT_EXIT)).toEqual([]);

    const nest = [1, 2].map((n, i) => ({ carrier_id: `PL-${n}`, action_id: sent[i].action_id, process_job_id: sent[i].process_job_id, product_id: `U-${n}` }));
    const restore = h.request(MESSAGE.RESTORE_GANTRY_STATE, { nest });
    await h.settle();
    expect(h.states().at(-1)).toMatchObject({ responding_to_uuid: restore.message_id, state_known: true });
    await wait(80);
    await h.settle();
    expect(h.events(MESSAGE.PRODUCT_EXIT).map((exit) => [exit.carrier_id, exit.product_id])).toEqual([['PL-1', 'U-1'], ['PL-2', 'U-2']]);
  });

  it("restarts after a trial unit's unload: a Last Will, a BIRTH, and a state that knows nothing", async () => {
    const h = await rig({ programs: programsOf(striking(AREA.GANTRY, GANTRY_FAULT.RESTART)) });
    h.sendMove({ carrierId: 'PL-7' });
    await h.settle();
    const reasons = h.telemetry().map((status) => status.status_reason);
    expect(reasons.slice(-2)).toEqual([STATUS_REASON.LWT, STATUS_REASON.BIRTH]);
    expect(h.telemetry().at(-1)).toMatchObject({ communication_state: COMMUNICATION.ONLINE });
    expect(h.names()).toEqual([MESSAGE.SCHEDULE_GANTRY_ACK, MESSAGE.PRODUCT_UNLOAD, MESSAGE.PRODUCT_PLACED]);
    expect(h.states().at(-1)).toMatchObject({ state_known: false });
  });
});
