import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { formSchemaTokenError } from '@hotmeshio/long-tail/build/shared/form-validation/form-schema-tokens';

import { STATION_STATE } from '../../../../../src/modules/constants';
import { stationFormFor } from '../../../../../src/workflows/twins/station/station-form';
import { stationTwin } from '../../../../../src/workflows/twins/station/station-twin';
import { scriptWaits, waitConfig } from '../../../../helpers/wait-script';

vi.mock('@dbos-inc/dbos-sdk', () => ({
  DBOS: { registerWorkflow: vi.fn((fn: unknown) => fn), startWorkflow: vi.fn(() => vi.fn()) },
  Error: { DBOSWorkflowCancelledError: class extends Error {} },
}));
vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities), STEP_ONCE: {} }));
vi.mock('../../../../../src/workflows/twins/twin-restart', () => ({ registerTwin: vi.fn((fn: unknown) => fn) }));
vi.mock('../../../../../src/activities/escalations/needs', () => ({ loseNeedsOf: vi.fn(async () => 0) }));
vi.mock('../../../../../src/activities/machines/fleet', () => ({
  readMachine: vi.fn(async () => ({ machineId: 'm', line: 'line-01', attributes: { cell: 'print', plateType: 'textured-pei' } })),
  changeMachine: vi.fn(async () => ({ ok: true, machine: {} })),
}));


const waits = conditional as unknown as Mock;
const UUID = 'c709ebb8-f0d3-4313-a781-b455b29d5db0';

beforeEach(() => {
  waits.mockReset();
});

describe('a station watch row', () => {
  it('reads as the station by name, keeps only alarms as items, and carries the help form', async () => {
    scriptWaits(waits, { 'twin-trim-01-1-running': null });
    await stationTwin({ siteId: 'site-1', fleetId: 'trimmer', machineId: 'trim-01', process: 'trimming', serialNumber: UUID });
    const config = waitConfig(waits, 'twin-trim-01-1-running');
    expect(config.description).toBe('trim-01 is running');
    expect(Object.keys(config.envelope.watch.take)).toEqual(['alarm']);
    expect(config.envelope.watch.until).toEqual({ any: [{ on: 'alarm', when: { state: 'raised', level: 'critical' } }, { is: { presence: 'offline' } }] });
    expect(config.formSchema).toEqual(stationFormFor(STATION_STATE.RUNNING));
    expect(config.metadata).toMatchObject({ serialNumber: UUID, process: 'trimming' });
  });

  it('carries help that passes the list-token check in every state', () => {
    for (const state of Object.values(STATION_STATE)) {
      expect(formSchemaTokenError(stationFormFor(state))).toBeNull();
      expect(stationFormFor(state)['x-lt-help']).toContain('hourly report');
    }
  });
});

describe('a station stopped on a fatal alarm', () => {
  const INPUT = { siteId: 'site-1', fleetId: 'trimmer', machineId: 'trim-01', process: 'trimming', serialNumber: UUID };
  const fatal = { matched: 'is:alarm=raised', $accumulated: [{ itemKey: 'alarm:STATION-FAULT:raised', payload: { kind: 'alarm', state: 'raised', level: 'critical', code: 'STATION-FAULT' } }] };

  it('parks a station-servicing row, and runs again once a person signs it back', async () => {
    scriptWaits(waits, {
      'twin-trim-01-1-running': fatal,
      'twin-trim-01-2-station-servicing': { note: 'cleared the jam' },
      'twin-trim-01-3-running': null,
    });
    await stationTwin(INPUT);
    expect(waits.mock.calls.map(([key]) => key)).toEqual(['twin-trim-01-1-running', 'twin-trim-01-2-station-servicing', 'twin-trim-01-3-running']);
    expect(waitConfig(waits, 'twin-trim-01-2-station-servicing')).toMatchObject({
      role: 'station-servicing',
      type: 'machine-service',
      subtype: STATION_STATE.FAULTED,
      description: 'trim-01 needs servicing: STATION-FAULT',
      metadata: { serialNumber: UUID, process: 'trimming', code: 'STATION-FAULT', machineState: STATION_STATE.FAULTED },
    });
  });

  it('asks again when the row expires, and ends when it is cancelled', async () => {
    scriptWaits(waits, { 'twin-trim-01-1-running': fatal, 'twin-trim-01-2-station-servicing': false, 'twin-trim-01-3-station-servicing': null });
    expect(await stationTwin(INPUT)).toEqual({ machineId: 'trim-01', stopped: true });
  });
});
