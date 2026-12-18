import { describe, expect, it, vi } from 'vitest';

import { CONVEYOR_ROLES, moveConveyor } from '../../../../src/brokers/conveyor';
import type { BrokerRow } from '../../../../src/brokers/rows';
import { conveyorTopic } from '../../../../src/floor/conveyor';
import { ESCALATION_STATUS, ROLE, ROW_TYPE } from '../../../../src/modules/constants';
import { fakeBrokerContext, page, refusedRead } from '../../../helpers/fake-broker-context';
import { trialRow } from '../../../helpers/crew-rig';
import { trialProgram } from '../../../helpers/trial-program';
import { FAST_PACE } from '../../../../src/trials';

const NOW = Date.parse('2026-12-10T12:01:00Z');

const need = (id: string, role: string, createdAt: string): BrokerRow =>
  ({ id, role, created_at: createdAt, metadata: { carrierId: `PL-${id}`, unitId: `A-1-${id}` } });

function rig(rows: BrokerRow[], minAgeSeconds = 30, nested: string[] = []) {
  const publish = vi.fn(async (_topic: string, _payload: string) => undefined);
  const { ctx, escalations, controller } = fakeBrokerContext();
  escalations.searchByFacets.mockImplementation(async (query: { role: string }) => page(rows.filter((row) => row.role === query.role)));
  const run = moveConveyor({ siteId: 'site-1', minAgeSeconds, publish, now: () => NOW, inNests: async () => new Set(nested) });
  return { run, ctx, escalations, publish, controller };
}

describe('moveConveyor', () => {
  it('reads each station queue for its unclaimed needs, oldest first', async () => {
    const { run, ctx, escalations } = rig([]);
    await run(ctx);
    expect(CONVEYOR_ROLES).toEqual([ROLE.MOUNTING, ROLE.EDGING, ROLE.INSPECTING]);
    for (const role of CONVEYOR_ROLES) {
      expect(escalations.searchByFacets).toHaveBeenCalledWith({
        role,
        types: [ROW_TYPE.NEED],
        status: ESCALATION_STATUS.PENDING,
        available: true,
        orderBy: [{ field: 'created_at', direction: 'asc' }],
        limit: 50,
      });
    }
  });

  it('tells each station a plate is at its entry once the need is old enough', async () => {
    const { run, ctx, publish } = rig([need('1', ROLE.MOUNTING, '2026-12-10T12:00:00Z'), need('2', ROLE.EDGING, '2026-12-10T12:00:50Z')]);
    expect(await run(ctx)).toEqual({ counts: { riding: 1, arrived: 1, nested: 0 } });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith(conveyorTopic('site-1', ROLE.MOUNTING), JSON.stringify({ carrierId: 'PL-1', needId: '1', unitId: 'A-1-1' }));
  });

  it("rides a trial's plate at its trial's pace, and other plates at the floor's", async () => {
    const trial = trialRow({ ...trialProgram(), pace: FAST_PACE });
    const rows = [
      { ...need('1', ROLE.EDGING, '2026-12-10T12:00:56Z'), metadata: { carrierId: 'PL-1', unitId: 'T-1-A-1', salesOrderId: 'T-1' } },
      { ...need('2', ROLE.EDGING, '2026-12-10T12:00:56Z'), metadata: { carrierId: 'PL-2', unitId: 'S-1-A-1', salesOrderId: 'S-1' } },
      trial,
    ];
    const { run, ctx, publish } = rig(rows);
    expect(await run(ctx)).toEqual({ counts: { riding: 1, arrived: 1, nested: 0 } });
    expect(publish).toHaveBeenCalledWith(conveyorTopic('site-1', ROLE.EDGING), expect.stringContaining('PL-1'));
  });

  it('takes its minimum age from its settings', async () => {
    const { run, ctx, publish } = rig([need('2', ROLE.EDGING, '2026-12-10T12:00:50Z')], 5);
    expect(await run(ctx)).toEqual({ counts: { riding: 0, arrived: 1, nested: 0 } });
    expect(publish).toHaveBeenCalledWith(conveyorTopic('site-1', ROLE.EDGING), expect.any(String));
  });

  it("holds back a plate still in the gantry's nest until its product_exit", async () => {
    const rows = [need('1', ROLE.MOUNTING, '2026-12-10T12:00:00Z'), need('2', ROLE.MOUNTING, '2026-12-10T12:00:00Z')];
    const { run, ctx, publish } = rig(rows, 30, ['PL-1']);
    expect(await run(ctx)).toEqual({ counts: { riding: 0, arrived: 1, nested: 1 } });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish).toHaveBeenCalledWith(conveyorTopic('site-1', ROLE.MOUNTING), expect.stringContaining('PL-2'));
  });

  it('stops sending once the pass is aborted', async () => {
    const { run, ctx, publish, controller } = rig([need('1', ROLE.MOUNTING, '2026-12-10T12:00:00Z')]);
    controller.abort();
    expect(await run(ctx)).toEqual({ counts: { riding: 0, arrived: 0, nested: 0 } });
    expect(publish).not.toHaveBeenCalled();
  });

  it('fails the pass when the read is refused', async () => {
    const { run, ctx, escalations, publish } = rig([]);
    escalations.searchByFacets.mockImplementation(async () => refusedRead());
    await expect(run(ctx)).rejects.toThrow('read escalations: forbidden');
    expect(publish).not.toHaveBeenCalled();
  });
});
