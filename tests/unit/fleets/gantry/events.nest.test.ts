import { Machines } from '@hotmeshio/long-tail';
import { describe, expect, it } from 'vitest';

import { GANTRY_COMMANDS } from '../../../../src/fleets/gantry/commands';
import { SentMoves } from '../../../../src/fleets/gantry/encode';
import { gantryEvents, stateOf } from '../../../../src/fleets/gantry/events';
import { GANTRY_MODE, MESSAGE, NEST_CONTENT, specCodec, stationMessage, type StationScope } from '../../../../src/fleets/spec';
import { HANDLER, WORKFLOW } from '../../../../src/modules/constants';
import { GANTRY_UUID } from '../../../../src/floor/tutorial-floor';
import { floorFleet } from '../../../helpers/station-harness';

const { JOB_EVENT, REPLY_STATUS } = Machines;
const TOPIC = `line/v1/site-1/line-01/eqp-host/${GANTRY_UUID}/events`;
const SCOPE: StationScope = { siteId: 'site-1', lineId: 'line-01', machineId: GANTRY_UUID, timezone: 'America/Chicago', stationId: GANTRY_UUID };
const ACTION = '5b0c2a91-6f3e-5d11-8a2b-0c9d8e7f6a51';
const PRINT = 'twin-p1s-02-3-printing~A-1042-1';

let n = 0;
function fromGantry(name: string, fields: Record<string, unknown> = {}, respondingTo: string | null = null) {
  const messageId = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  return stationMessage(name, SCOPE, { messageId, at: new Date('2026-12-18T15:00:00.000Z'), respondingTo }, fields);
}

const STATE = {
  state_known: true,
  mode: GANTRY_MODE.IDLE,
  current_action: null,
  queued_actions: [],
  gripper_carrier_id: null,
  nest_capacity: 6,
  nest: [{ slot: 1, content: NEST_CONTENT.PRINTED, carrier_id: 'PL-7', action_id: ACTION, process_job_id: PRINT, product_id: 'A-1042-1', unloaded_at: '2026-12-18T14:59:00.000Z' }],
  magazine_blanks: null,
};

function rig() {
  const sent = new SentMoves();
  sent.noteJob(PRINT, ACTION);
  sent.note('ask-1', 'cmd-ask');
  const codec = specCodec({ root: 'line/v1', fleet: floorFleet('gantry'), timezone: 'UTC', commands: GANTRY_COMMANDS, events: gantryEvents(sent) });
  return (message: Record<string, unknown>) => codec.decode(TOPIC, JSON.stringify(message));
}

describe('gantryEvents: the nest and its state', () => {
  it("reads an exit as its action's release, found by the finished print, and tells the nest record, receipted once", () => {
    const decode = rig();
    const exit = fromGantry(MESSAGE.PRODUCT_EXIT, { process_job_id: PRINT, product_id: 'A-1042-1', carrier_id: 'PL-7', departure_reason: 'NORMAL_TRANSFER' });
    const [released, report] = decode(exit);
    expect(released.body?.body).toMatchObject({ event: JOB_EVENT.RELEASED, jobId: ACTION, unitId: ACTION, carrierId: 'PL-7' });
    expect(released.receiptId).toBe(exit.message_id);
    expect(report.notice).toMatchObject({ kind: MESSAGE.PRODUCT_EXIT, workflow: { type: WORKFLOW.GANTRY_EXIT }, handle: HANDLER.GANTRY_EXIT });
    expect(report.body?.body).toMatchObject({ carrier_id: 'PL-7', process_job_id: PRINT });
    expect(report.receiptId).toBeUndefined();
  });

  it('reads an exit whose print it never sent by the print itself', () => {
    const [released] = rig()(fromGantry(MESSAGE.PRODUCT_EXIT, { process_job_id: 'job-1', product_id: 'A-9', carrier_id: 'PL-9' }));
    expect(released.body?.body).toMatchObject({ event: JOB_EVENT.RELEASED, jobId: 'job-1', unitId: 'A-9' });
  });

  it('reads a state that answers a request as the reply, its state as data, for the command row', () => {
    const [reply] = rig()(fromGantry(MESSAGE.GANTRY_STATE, STATE, 'ask-1'));
    expect(reply.parsed).toMatchObject({ kind: 'reply' });
    expect(reply.body?.body).toEqual({ cmdId: 'cmd-ask', status: REPLY_STATUS.ACCEPTED, reason: '', data: STATE });
    expect(reply.notice).toBeUndefined();
  });

  it('reads a state sent unasked, after a BIRTH, as a report the site reconciles in place', () => {
    const [seen] = rig()(fromGantry(MESSAGE.GANTRY_STATE, { ...STATE, state_known: false }));
    expect(seen.parsed).toMatchObject({ kind: 'report', key: MESSAGE.GANTRY_STATE });
    expect(seen.notice).toMatchObject({ workflow: { type: WORKFLOW.GANTRY_STATE }, handle: HANDLER.GANTRY_STATE });
    expect(seen.receiptId).toBeUndefined();
  });

  it('keeps only the state fields as the data', () => {
    expect(stateOf({ ...STATE, message_id: 'x', site_id: 'site-1' })).toEqual(STATE);
    expect(stateOf({}).nest).toBeNull();
  });
});
