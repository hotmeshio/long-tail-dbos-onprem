import { afterEach, describe, expect, it, vi } from 'vitest';

import { ACTION_TYPE } from '../../../../src/fleets/gantry/encode';
import { ACK_RESULT, COMMUNICATION, DEPARTURE, MESSAGE, SCAN_STATUS, STATUS_REASON } from '../../../../src/fleets/spec';
import { keysOf, specKeysOf } from '../../../fixtures/spec-keys';
import { GANTRY_MOVE, LOG_EVENTS } from '../../../../src/modules/constants';
import { makeGantryHarness as rig } from '../../../helpers/gantry-harness';

afterEach(() => vi.restoreAllMocks());

describe('MockGantry', () => {
  it('says BIRTH on its telemetry and sends no ready signal: the site sends one action at a time', async () => {
    const { telemetry, names, gantry, logged } = await rig();
    expect(telemetry()[0]).toMatchObject({ message_name: MESSAGE.CONNECTION_STATUS, status_reason: STATUS_REASON.BIRTH, communication_state: COMMUNICATION.ONLINE });
    expect(names()).toEqual([]);
    expect(logged.contexts(LOG_EVENTS.GANTRY_ONLINE)).toEqual([expect.objectContaining({ machineId: 'gantry-01' })]);
    await gantry.stop();
  });

  it('acknowledges schedule_gantry, echoing the action, printer, location and plate, in the spec shape', async () => {
    const { sendMove, settle, acks } = await rig();
    const sent = sendMove({}, 'cmd-1');
    await settle();
    const [ack] = acks();
    expect(keysOf(ack)).toEqual(specKeysOf(MESSAGE.SCHEDULE_GANTRY_ACK));
    expect(ack).toMatchObject({
      action_id: sent.action_id, printer_id: sent.printer_id, printer_location: 'line-01-P02', carrier_id: 'PL-7',
      result: ACK_RESULT.ACCEPTED, reason_code: null, responding_to_uuid: sent.message_id, retry: 0,
    });
  });

  it('unloads as a swap: product_unload names the plate taken off and the blank seated, the blank is scanned, the printed plate exits', async () => {
    const { sendMove, settle, names, events, entered, gantry } = await rig();
    const sent = sendMove({ printer: 'PRN-002', carrierId: 'PL-7' });
    await settle();
    expect(names()).toEqual([MESSAGE.SCHEDULE_GANTRY_ACK, MESSAGE.PRODUCT_UNLOAD, MESSAGE.PRODUCT_ENTRY_SCAN, MESSAGE.PRODUCT_EXIT]);
    const [unload] = events(MESSAGE.PRODUCT_UNLOAD);
    expect(keysOf(unload)).toEqual(specKeysOf(MESSAGE.PRODUCT_UNLOAD));
    expect(unload).toMatchObject({
      action_id: sent.action_id, printer_id: sent.printer_id, printer_location: 'line-01-P02', process_job_id: sent.process_job_id,
      carrier_id: 'PL-7', action_type: ACTION_TYPE.SWAP, placed_carrier_id: 'PL-NEW', responding_to_uuid: null,
    });
    const [scan] = events(MESSAGE.PRODUCT_ENTRY_SCAN);
    expect(keysOf(scan)).toEqual(specKeysOf('product_entry_scan_placement'));
    expect(scan).toMatchObject({ action_id: sent.action_id, carrier_id: 'PL-NEW', scan_data: 'PL-NEW', scan_status: SCAN_STATUS.READ });
    const [exit] = events(MESSAGE.PRODUCT_EXIT);
    expect(keysOf(exit)).toEqual(specKeysOf(MESSAGE.PRODUCT_EXIT));
    expect(exit).toMatchObject({ carrier_id: 'PL-7', product_id: 'A-1042-1', process_job_id: sent.process_job_id, departure_reason: DEPARTURE.NORMAL_TRANSFER, destination_station_id: 'mount-01' });
    expect(entered).toEqual(['PL-7']);
    expect(gantry.position).toBe('line-01-P02');
  });

  it('loads a bare bed: one blank seated and scanned, nothing picked, no exit', async () => {
    const { sendMove, settle, names, events, entered } = await rig();
    const sent = sendMove({ move: GANTRY_MOVE.LOAD, carrierId: null });
    await settle();
    expect(sent).toMatchObject({ action_type: ACTION_TYPE.LOAD, carrier_id: null });
    expect(sent).not.toHaveProperty('allow_swap');
    expect(names()).toEqual([MESSAGE.SCHEDULE_GANTRY_ACK, MESSAGE.PRODUCT_ENTRY_SCAN]);
    expect(events(MESSAGE.PRODUCT_ENTRY_SCAN)[0]).toMatchObject({ action_id: sent.action_id, carrier_id: 'PL-NEW', scan_status: SCAN_STATUS.READ });
    expect(entered).toEqual([]);
  });

  it('says graceful shutdown on stop, and leaves a Last Will that reads offline', async () => {
    const graceful = await rig();
    await graceful.gantry.stop();
    expect(graceful.telemetry().at(-1)).toMatchObject({ status_reason: STATUS_REASON.GRACEFUL_SHUTDOWN, communication_state: COMMUNICATION.OFFLINE });

    const dropped = await rig();
    dropped.broker.disconnect(dropped.clientId, false);
    await dropped.settle();
    const will = dropped.telemetry().find((body) => body.status_reason === STATUS_REASON.LWT);
    expect(will).toMatchObject({ communication_state: COMMUNICATION.OFFLINE, ts: null });
    expect(will?.prepared_at).toEqual(expect.any(String));
  });
});
