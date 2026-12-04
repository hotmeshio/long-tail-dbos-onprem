import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import { ROLE, STATION_STATE } from '../../../src/modules/constants';
import { scriptWaits, waitConfig, waitKeys } from '../../helpers/wait-script';

const dbos = vi.hoisted(() => {
  process.env.TWIN_STATES_PER_RUN = '3';
  return { startWorkflow: vi.fn(() => vi.fn(async () => undefined)) };
});
vi.mock('@dbos-inc/dbos-sdk', () => ({ DBOS: { registerWorkflow: vi.fn((fn: unknown) => fn), startWorkflow: dbos.startWorkflow } }));
vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));

import { stationTwin } from '../../../src/workflows/station-twin';
import { twinWorkflowId } from '../../../src/workflows/printer-twin';

const waits = conditional as unknown as Mock;
const station = { siteId: 'site-1', fleetId: 'finish-1', machineId: 'glue-01', role: ROLE.GLUER };
const key = (n: number, state: string) => `${twinWorkflowId(station)}-${n}-${state}`;
const woke = (matched: string) => ({ matched, aggregate: {}, $accumulated: [], $trigger: 'resolve' });

beforeEach(() => {
  waits.mockReset();
  dbos.startWorkflow.mockClear();
});

describe('stationTwin', () => {
  it('watches idling and working in turn, then hands on', async () => {
    scriptWaits(waits, {
      [key(0, STATION_STATE.IDLING)]: woke('on:started'),
      [key(1, STATION_STATE.WORKING)]: woke('on:finished'),
      [key(2, STATION_STATE.IDLING)]: woke('after:1d'),
    });
    expect(await stationTwin({ station })).toEqual({ machineId: 'glue-01', state: STATION_STATE.IDLING, next: twinWorkflowId(station, 1) });
    expect(waitKeys(waits)).toEqual([key(0, 'idling'), key(1, 'working'), key(2, 'idling')]);
    expect(waitConfig(waits, key(1, 'working'))).toMatchObject({ type: 'machine-watch', subtype: 'working', role: ROLE.GLUER });
  });

  it('stops when cancelled or refused', async () => {
    scriptWaits(waits, { [key(0, STATION_STATE.IDLING)]: null });
    expect(await stationTwin({ station })).toMatchObject({ stopped: 'cancelled' });
    waits.mockReset();
    scriptWaits(waits, { [key(0, STATION_STATE.IDLING)]: { refused: true, reason: 'gone' } });
    expect(await stationTwin({ station })).toMatchObject({ stopped: 'gone' });
  });
});
