import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as planActivities from '../../../../src/activities/order/plan';
import { ESCALATION_SUBTYPE, ESCALATION_TYPE, OUTCOME, ROLE, ROW_TYPE, WAIT_TIMEOUT, processJobId } from '../../../../src/modules/constants';
import { orderPipeline } from '../../../../src/workflows/order/order-pipeline';
import { LINE, PROFILE, SALES_ORDER_ID, orderPipelineInput } from '../../../helpers/sales-order-fixtures';
import { scriptWaits, waitConfig, waitKeys } from '../../../helpers/wait-script';

vi.mock('@dbos-inc/dbos-sdk', () => ({ DBOS: { registerWorkflow: vi.fn((fn: unknown) => fn) } }));
vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities) }));
vi.mock('../../../../src/activities/order/plan', () => ({ planOrder: vi.fn(), planSalesOrder: vi.fn() }));

const waits = conditional as unknown as Mock;
const planOrder = vi.mocked(planActivities.planOrder);
const input = orderPipelineInput();
const U = input.unitId;
const PRINT = { gcodeUrl: 'http://assets.invalid/esc-1001/A-1042-round-48.gcode.3mf', sha256: 'a'.repeat(64), ...PROFILE };
const JOB = (step: string) => ({ workOrderId: `wo-${step}` });
const FACETS = { unitId: U, orderId: 'A-1042', salesOrderId: SALES_ORDER_ID };

const DONE = { outcome: OUTCOME.DONE };
const PRINTED = { outcome: OUTCOME.DONE, carrierId: 'PLT-7', serialNumber: 'PRN-001' };
const BAGGED = { $trigger: 'count', $accumulated: [{ itemKey: U }] };

/** The waits of a unit that prints once and passes every station, keyed from `start`. */
const happyPath = (start: number, serialNumber = 'PRN-001') => ({
  [`${U}-${start}-printing`]: { ...PRINTED, serialNumber },
  [`${U}-${start + 1}-edging`]: DONE,
  [`${U}-${start + 2}-mounting`]: DONE,
  [`${U}-${start + 3}-inspecting`]: DONE,
});

beforeEach(() => {
  waits.mockReset();
  planOrder.mockReset();
  planOrder.mockResolvedValue({
    site: 'site-1',
    print: PRINT,
    stations: { edging: JOB('edging'), mounting: JOB('mounting'), inspecting: JOB('inspecting') },
  } as unknown as Awaited<ReturnType<typeof planActivities.planOrder>>);
});

describe('orderPipeline', () => {
  it('plans the unit from its item and its sales order profile', async () => {
    scriptWaits(waits, { ...happyPath(1), [`${U}-5-packaging`]: BAGGED });
    await orderPipeline(input);
    expect(planOrder).toHaveBeenCalledWith({ escalationId: 'esc-1001', item: input.item, profile: PROFILE });
  });

  it('prints first on the printer its sales order reserved, on its line', async () => {
    scriptWaits(waits, { ...happyPath(1), [`${U}-5-packaging`]: BAGGED });
    await orderPipeline(input);
    expect(waitConfig(waits, `${U}-1-printing`)).toMatchObject({
      role: ROLE.PRINTING,
      type: ROW_TYPE.NEED,
      subtype: ROLE.PRINTING,
      description: `${U} needs printing`,
      priority: 3,
      metadata: { ...FACETS, attempt: 1, priority: 3, ...PRINT, serialNumber: 'PRN-001', lineId: LINE },
      withResolution: true,
      timeout: WAIT_TIMEOUT.OPERATOR,
    });
  });

  it("carries the plate and the station's job on each station need", async () => {
    scriptWaits(waits, { ...happyPath(1), [`${U}-5-packaging`]: BAGGED });
    await orderPipeline(input);
    expect(waitConfig(waits, `${U}-2-edging`)).toMatchObject({
      role: ROLE.EDGING,
      metadata: { ...FACETS, carrierId: 'PLT-7', processJobId: processJobId(`${U}-2-edging`), job: JOB('edging') },
      accumulate: {},
    });
  });

  it('waits at final inspection for one bag scan, naming its bag', async () => {
    scriptWaits(waits, { ...happyPath(1), [`${U}-5-packaging`]: BAGGED });
    expect(await orderPipeline(input)).toEqual({ unitId: U, bagged: true, step: 'bagged' });
    expect(waitConfig(waits, `${U}-5-packaging`)).toMatchObject({
      role: ROLE.PACKAGING,
      type: ESCALATION_TYPE.ROLLUP,
      subtype: ESCALATION_SUBTYPE.PACKAGING,
      description: `${U} needs packing into ${SALES_ORDER_ID}`,
      metadata: { ...FACETS, bagKey: SALES_ORDER_ID, attempt: 1, carrierId: 'PLT-7' },
      accumulate: { max: 1 },
      timeout: WAIT_TIMEOUT.PACKAGE,
    });
  });

  it('asks a reviewer after a failed print, then prints again on the printer reserved', async () => {
    scriptWaits(waits, {
      [`${U}-1-printing`]: { outcome: OUTCOME.FAILED, code: 'spaghetti' },
      [`${U}-2-reviewer`]: { next: 'printing' },
      [`${U}-3-prioritizing`]: { lineId: LINE, printers: ['PRN-002'] },
      ...happyPath(4, 'PRN-002'),
      [`${U}-8-packaging`]: BAGGED,
    });
    expect((await orderPipeline(input)).bagged).toBe(true);
    expect(waitConfig(waits, `${U}-2-reviewer`)).toMatchObject({
      role: ROLE.REVIEWER,
      description: `${U} needs a reviewer: spaghetti`,
      metadata: { ...FACETS, stoppedAt: 'printing' },
    });
    expect(waitConfig(waits, `${U}-3-prioritizing`)).toMatchObject({
      role: ROLE.PRIORITIZING,
      subtype: ESCALATION_SUBTYPE.UNIT,
      priority: 2,
      metadata: { ownerId: U, salesOrderId: SALES_ORDER_ID, printers: 1, ...PROFILE, lineId: LINE, reprint: true },
    });
    expect(waitConfig(waits, `${U}-4-printing`).metadata).toMatchObject({ serialNumber: 'PRN-002', attempt: 2, priority: 2 });
  });

  it('asks again as the same attempt when its reservation lapsed', async () => {
    scriptWaits(waits, {
      [`${U}-1-printing`]: { outcome: OUTCOME.UNRESERVED, code: 'PRN-001 was not free' },
      [`${U}-2-prioritizing`]: { lineId: LINE, printers: ['PRN-003'] },
      ...happyPath(3, 'PRN-003'),
      [`${U}-7-packaging`]: BAGGED,
    });
    await orderPipeline(input);
    expect(waitConfig(waits, `${U}-2-prioritizing`).metadata.reprint).toBe(false);
    expect(waitConfig(waits, `${U}-3-printing`).metadata).toMatchObject({ serialNumber: 'PRN-003', attempt: 1 });
  });

  it("asks a reviewer when final inspection rejects the unit, with the packer's step as the form's start", async () => {
    scriptWaits(waits, {
      ...happyPath(1),
      [`${U}-5-packaging`]: { $trigger: 'resolve', $accumulated: [], outcome: OUTCOME.REJECTED, reason: 'fit', returnTo: 'edging' },
      [`${U}-6-reviewer`]: { next: 'edging' },
      [`${U}-7-edging`]: DONE,
      [`${U}-8-mounting`]: DONE,
      [`${U}-9-inspecting`]: DONE,
      [`${U}-10-packaging`]: BAGGED,
    });
    expect((await orderPipeline(input)).bagged).toBe(true);
    expect(waitConfig(waits, `${U}-6-reviewer`)).toMatchObject({
      description: `${U} needs a reviewer: fit`,
      metadata: { ...FACETS, stoppedAt: 'packaging', carrierId: 'PLT-7' },
      envelope: { formDefaults: { next: 'edging' } },
    });
    expect(waitKeys(waits).slice(6)).toEqual([`${U}-7-edging`, `${U}-8-mounting`, `${U}-9-inspecting`, `${U}-10-packaging`]);
  });

  it('prints again, through prioritizing, when the reviewer sends a rejected unit to printing', async () => {
    scriptWaits(waits, {
      ...happyPath(1),
      [`${U}-5-packaging`]: { $trigger: 'resolve', $accumulated: [], outcome: OUTCOME.REJECTED, reason: 'cosmetic', returnTo: 'printing' },
      [`${U}-6-reviewer`]: { next: 'printing' },
      [`${U}-7-prioritizing`]: { lineId: LINE, printers: ['PRN-002'] },
      ...happyPath(8, 'PRN-002'),
      [`${U}-12-packaging`]: BAGGED,
    });
    expect((await orderPipeline(input)).bagged).toBe(true);
    expect(waitConfig(waits, `${U}-7-prioritizing`).metadata).toMatchObject({ reprint: true, lineId: LINE });
    expect(waitConfig(waits, `${U}-8-printing`).metadata).toMatchObject({ serialNumber: 'PRN-002', attempt: 2 });
  });

  it('posts the review again when it ends with no choice', async () => {
    scriptWaits(waits, {
      [`${U}-1-printing`]: { outcome: OUTCOME.FAILED, code: 'spaghetti' },
      [`${U}-2-reviewer`]: false,
      [`${U}-3-reviewer`]: { next: 'printing' },
      [`${U}-4-prioritizing`]: { lineId: LINE, printers: ['PRN-001'] },
      ...happyPath(5),
      [`${U}-9-packaging`]: BAGGED,
    });
    expect((await orderPipeline(input)).bagged).toBe(true);
    expect(waitConfig(waits, `${U}-3-reviewer`)).toMatchObject({ description: `${U} needs a reviewer: spaghetti`, metadata: { stoppedAt: 'printing' } });
  });

  it('asks a reviewer when packaging is answered without a bag scan or a rejection', async () => {
    scriptWaits(waits, {
      ...happyPath(1),
      [`${U}-5-packaging`]: { $trigger: 'resolve', $accumulated: [] },
      [`${U}-6-reviewer`]: { next: 'packaging' },
      [`${U}-7-packaging`]: BAGGED,
    });
    expect((await orderPipeline(input)).bagged).toBe(true);
    expect(waitConfig(waits, `${U}-6-reviewer`)).toMatchObject({
      role: ROLE.REVIEWER,
      description: `${U} needs a reviewer: packaging was answered without a bag scan`,
      metadata: { ...FACETS, stoppedAt: 'packaging' },
    });
    expect(waitConfig(waits, `${U}-6-reviewer`).envelope).toBeUndefined();
  });
});
