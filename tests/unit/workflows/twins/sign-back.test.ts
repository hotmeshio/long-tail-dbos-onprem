import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as fleet from '../../../../src/activities/machines/fleet';
import { FLEET } from '../../../../src/modules/constants';
import { signBack } from '../../../../src/workflows/twins/sign-back';

vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities) }));
vi.mock('../../../../src/activities/machines/fleet', () => ({ readMachine: vi.fn(), changeMachine: vi.fn() }));

// One sign-back for every machine: its settings filled in from the registry,
// the changed ones written there, and a refusal asked again with its reason.

const waits = conditional as unknown as Mock;
const STATION = { machineId: 'trim-01', line: 'line-01', attributes: { cell: 'finishing' } };
const row = vi.fn(({ defaults, refusal }: { defaults: Record<string, unknown>; refusal: string | null }) => ({
  role: 'station-servicing', type: 'service', description: refusal ?? 'trim-01 needs servicing', envelope: { formDefaults: defaults },
}));

beforeEach(() => {
  waits.mockReset();
  row.mockClear();
  vi.mocked(fleet.readMachine).mockReset().mockResolvedValue(STATION as never);
  vi.mocked(fleet.changeMachine).mockReset().mockResolvedValue({ ok: true, machine: STATION } as never);
});

describe('signing a machine back', () => {
  it('fills in the settings as they stand with the twin\'s own defaults', async () => {
    waits.mockResolvedValueOnce({ note: 'cleaned', line: 'line-01', cell: 'finishing' });
    const out = await signBack('k', FLEET.TRIMMER, 'trim-01', { note: 'jammed' }, row);
    expect(row.mock.calls[0][0]).toEqual({ defaults: { line: 'line-01', cell: 'finishing', note: 'jammed' }, refusal: null });
    expect(out).toMatchObject({ answer: { note: 'cleaned' }, change: {} });
    expect(fleet.changeMachine).not.toHaveBeenCalled();
    expect(waits.mock.calls[0][1]).toMatchObject({ signalKey: 'k' });
  });

  it('writes the settings that changed', async () => {
    waits.mockResolvedValueOnce({ line: 'line-03', cell: 'addon' });
    await signBack('k', FLEET.TRIMMER, 'trim-01', {}, row);
    expect(fleet.changeMachine).toHaveBeenCalledWith(FLEET.TRIMMER, 'trim-01', { line: 'line-03', attributes: { set: { cell: 'addon' } } });
  });

  it('answers null when the row is cancelled and false when it times out', async () => {
    waits.mockResolvedValueOnce(null);
    expect(await signBack('k', FLEET.TRIMMER, 'trim-01', {}, row)).toBeNull();
    waits.mockResolvedValueOnce(false);
    expect(await signBack('k', FLEET.TRIMMER, 'trim-01', {}, row)).toBe(false);
  });

  it('stops asking after the fleet refuses every answer', async () => {
    vi.mocked(fleet.changeMachine).mockResolvedValue({ ok: false, refusal: 'taken' } as never);
    waits.mockResolvedValue({ line: 'line-03' });
    expect(await signBack('k', FLEET.TRIMMER, 'trim-01', {}, row)).toBe(false);
    expect(waits.mock.calls.map(([key]) => key)).toEqual(['k', 'k-ask-1', 'k-ask-2', 'k-ask-3', 'k-ask-4']);
    expect(row.mock.calls[1][0]).toEqual({ defaults: { line: 'line-03' }, refusal: 'taken' });
  });

  it('refuses a move between the automated and the manual line, and asks again with the line it is on', async () => {
    waits.mockResolvedValueOnce({ line: 'line-02', cell: 'finishing' }).mockResolvedValueOnce({ line: 'line-01', note: 'stays' });
    const out = await signBack('k', FLEET.TRIMMER, 'trim-01', {}, row);
    expect(row.mock.calls[1][0]).toEqual({
      defaults: { line: 'line-01', cell: 'finishing' },
      refusal: 'trim-01 stays on line-01: the automated and manual lines never share a machine',
    });
    expect(fleet.changeMachine).not.toHaveBeenCalled();
    expect(out).toMatchObject({ answer: { note: 'stays' } });
  });
});
