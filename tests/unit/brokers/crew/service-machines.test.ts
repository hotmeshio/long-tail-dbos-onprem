import { describe, expect, it } from 'vitest';

import { SERVICING_ROLES, serviceMachines } from '../../../../src/brokers/crew';
import type { BrokerRow } from '../../../../src/brokers/rows';
import { ROLE } from '../../../../src/modules/constants';
import { ON_PAUSE } from '../../../../src/trials';
import { FRESH, NOW, RIPE, crewContext, trialRow } from '../../../helpers/crew-rig';
import { trialProgram } from '../../../helpers/trial-program';

const service = (id: string, role: string, metadata: Record<string, unknown>, createdAt = RIPE): BrokerRow => ({ id, role, created_at: createdAt, metadata: { serialNumber: 'PRN-001', ...metadata } });

describe('serviceMachines', () => {
  it('reads the servicing and trial queues', () => {
    expect(SERVICING_ROLES).toEqual([ROLE.PRINT_SERVICING, ROLE.GANTRY_SERVICING, ROLE.STATION_SERVICING, ROLE.TRIALS]);
  });

  it("resumes a trial unit's paused print, or calls it lost, as the trial says, and signs the plate back", async () => {
    const lost = { ...trialProgram(), printer: { rate: 0, kind: 'any', onPause: ON_PAUSE.LOST } };
    for (const [program, print] of [[trialProgram(), ON_PAUSE.RESUME], [lost, ON_PAUSE.LOST]] as const) {
      const { ctx, escalations } = crewContext([trialRow(program), service('s-1', ROLE.PRINT_SERVICING, { unitId: 'T-1-A-1', printAboard: true, carrierId: 'PL-1' })]);
      expect(await serviceMachines({ now: () => NOW })(ctx)).toEqual({ counts: { trials: 1, serviced: 1 } });
      expect(escalations.resolve).toHaveBeenCalledWith({ id: 's-1', resolverPayload: { print, carrierId: 'PL-1', note: 'trial crew' } });
    }
  });

  it('signs back a printer with no unit aboard, the gantry and a station, while a trial runs', async () => {
    const rows = [service('s-1', ROLE.PRINT_SERVICING, {}), service('g-1', ROLE.GANTRY_SERVICING, { serialNumber: 'gantry-01' }), service('t-1', ROLE.STATION_SERVICING, { serialNumber: 'uuid-1' })];
    const { ctx, escalations } = crewContext([trialRow(trialProgram()), ...rows]);
    expect(await serviceMachines({ now: () => NOW })(ctx)).toEqual({ counts: { trials: 1, serviced: 3 } });
    expect(escalations.resolve.mock.calls.map(([call]) => call)).toEqual([
      { id: 's-1', resolverPayload: { note: 'trial crew' } }, { id: 'g-1', resolverPayload: { note: 'trial crew' } }, { id: 't-1', resolverPayload: { note: 'trial crew' } },
    ]);
  });

  it("waits the crew's time, leaves a unit of no trial to a person, and does nothing with no trial", async () => {
    const { ctx, escalations } = crewContext([trialRow(trialProgram()), service('s-1', ROLE.PRINT_SERVICING, {}, FRESH), service('s-2', ROLE.PRINT_SERVICING, { unitId: 'S-1-A-1' })]);
    expect(await serviceMachines({ now: () => NOW })(ctx)).toEqual({ counts: { trials: 1, serviced: 0 } });
    expect(escalations.resolve).not.toHaveBeenCalled();
    const idle = crewContext([service('s-1', ROLE.PRINT_SERVICING, {})]);
    expect(await serviceMachines({ now: () => NOW })(idle.ctx)).toEqual({ counts: { trials: 0 } });
  });
});
