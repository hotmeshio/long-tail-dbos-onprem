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

const waits = conditional as unknown as Mock;
const UUID = 'c709ebb8-f0d3-4313-a781-b455b29d5db0';

beforeEach(() => {
  waits.mockReset();
});

describe('a station watch row', () => {
  it('reads as the station by name, keeps only alarms as items, and carries the help form', async () => {
    scriptWaits(waits, { 'twin-edge-01-1-running': null });
    await stationTwin({ siteId: 'site-1', fleetId: 'line-01', machineId: 'edge-01', process: 'edging', serialNumber: UUID });
    const config = waitConfig(waits, 'twin-edge-01-1-running');
    expect(config.description).toBe('edge-01 is running');
    expect(Object.keys(config.envelope.watch.take)).toEqual(['alarm']);
    expect(config.formSchema).toEqual(stationFormFor(STATION_STATE.RUNNING));
    expect(config.metadata).toMatchObject({ serialNumber: UUID, process: 'edging' });
  });

  it('carries help that passes the list-token check in every state', () => {
    for (const state of Object.values(STATION_STATE)) {
      expect(formSchemaTokenError(stationFormFor(state))).toBeNull();
      expect(stationFormFor(state)['x-lt-help']).toContain('hourly report');
    }
  });
});
