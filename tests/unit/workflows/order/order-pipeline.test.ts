import { conditional } from '@hotmeshio/long-tail-dbos';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

import * as planActivities from '../../../../src/activities/order/plan';
import * as knowledgeActivities from '../../../../src/activities/knowledge';
import { routeOf } from '../../../../src/floor/line-route';
import { LINE_LOOKUPS, REJECT_REASONS, ROUTE, lookupId } from '../../../../src/knowledge';
import { ESCALATION_SUBTYPE, ESCALATION_TYPE, OUTCOME, PROCESS, ROLE, ROW_TYPE, WAIT_TIMEOUT, processJobId } from '../../../../src/modules/constants';
import { orderPipeline } from '../../../../src/workflows/order/order-pipeline';
import { LINE, PROFILE, SALES_ORDER_ID, orderPipelineInput } from '../../../helpers/sales-order-fixtures';
import { pinnedAt } from '../../../helpers/pinned';
import { scriptWaits, waitConfig, waitKeys } from '../../../helpers/wait-script';

vi.mock('@dbos-inc/dbos-sdk', () => ({ DBOS: { registerWorkflow: vi.fn((fn: unknown) => fn) } }));
vi.mock('@hotmeshio/long-tail-dbos', () => ({ conditional: vi.fn() }));
vi.mock('../../../../src/lib/durable', () => ({ proxySteps: vi.fn((activities: unknown) => activities) }));
vi.mock('../../../../src/activities/order/plan', () => ({ planOrder: vi.fn(), planSalesOrder: vi.fn() }));
vi.mock('../../../../src/activities/knowledge', () => ({ pinLookups: vi.fn() }));

const waits = conditional as unknown as Mock;
const planOrder = vi.mocked(planActivities.planOrder);
const pinLookups = vi.mocked(knowledgeActivities.pinLookups);
const ROUTE_REF = { domain: 'line', key: 'route', version: 3, as: 'route' };
const REASONS_REF = { domain: 'line', key: 'reject-reasons', version: 3, as: 'reasons' };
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
  [`${U}-${start + 1}-mounting`]: DONE,
  [`${U}-${start + 2}-edging`]: DONE,
  [`${U}-${start + 3}-inspecting`]: DONE,
});

beforeEach(() => {
  waits.mockReset();
  planOrder.mockReset();
  pinLookups.mockReset();
  pinLookups.mockResolvedValue(pinnedAt(3, ...LINE_LOOKUPS));
  planOrder.mockResolvedValue({
    site: 'site-1',
    print: PRINT,
    stations: { mounting: JOB('mounting'), edging: JOB('edging'), inspecting: JOB('inspecting') },
  } as unknown as Awaited<ReturnType<typeof planActivities.planOrder>>);
});

describe('orderPipeline', () => {
  it('plans the unit from its item and its sales order profile', async () => {
    scriptWaits(waits, { ...happyPath(1), [`${U}-5-packaging`]: BAGGED });
    await orderPipeline(input);
    expect(planOrder).toHaveBeenCalledWith({ escalationId: 'esc-1001', item: input.item, profile: PROFILE });
    expect(pinLookups).toHaveBeenCalledExactlyOnceWith(LINE_LOOKUPS.map(lookupId));
  });

  it('works the stations in the order of the route it pinned', async () => {
    pinLookups.mockResolvedValue({ ...pinnedAt(1, REJECT_REASONS), [lookupId(ROUTE)]: { version: 1, data: routeOf([PROCESS.EDGING, PROCESS.MOUNTING, PROCESS.INSPECTING]) } });
    scriptWaits(waits, {
      [`${U}-1-printing`]: PRINTED,
      [`${U}-2-edging`]: DONE,
      [`${U}-3-mounting`]: DONE,
      [`${U}-4-inspecting`]: DONE,
      [`${U}-5-packaging`]: BAGGED,
    });
    expect((await orderPipeline(input)).bagged).toBe(true);
    expect(waitKeys(waits)).toEqual([`${U}-1-printing`, `${U}-2-edging`, `${U}-3-mounting`, `${U}-4-inspecting`, `${U}-5-packaging`]);
    expect(waitConfig(waits, `${U}-5-packaging`).lookups).toEqual([{ ...ROUTE_REF, version: 1 }, { ...REASONS_REF, version: 1 }]);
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
      metadata: { ...FACETS, attempt: 1, priority: 3, ...PRINT, serialNumber: 'PRN-001', line: LINE },
      withResolution: true,
      timeout: WAIT_TIMEOUT.OPERATOR,
    });
  });

  it("carries the plate and the station's job on each station need", async () => {
    scriptWaits(waits, { ...happyPath(1), [`${U}-5-packaging`]: BAGGED });
    await orderPipeline(input);
    expect(waitKeys(waits)).toEqual([`${U}-1-printing`, `${U}-2-mounting`, `${U}-3-edging`, `${U}-4-inspecting`, `${U}-5-packaging`]);
    expect(waitConfig(waits, `${U}-2-mounting`)).toMatchObject({
      role: ROLE.MOUNTING,
      metadata: { ...FACETS, carrierId: 'PLT-7', processJobId: processJobId(`${U}-2-mounting`), job: JOB('mounting') },
      accumulate: {},
    });
    expect(waitConfig(waits, `${U}-2-mounting`).lookups).toBeUndefined();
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
      lookups: [ROUTE_REF, REASONS_REF],
      accumulate: { max: 1 },
      timeout: WAIT_TIMEOUT.PACKAGE,
    });
  });

  it('asks a reviewer after a failed print, then prints again on the printer reserved', async () => {
    scriptWaits(waits, {
      [`${U}-1-printing`]: { outcome: OUTCOME.FAILED, code: 'spaghetti' },
      [`${U}-2-automated-reviewing`]: { next: 'printing' },
      [`${U}-3-prioritizing`]: { line: LINE, printers: ['PRN-002'] },
      ...happyPath(4, 'PRN-002'),
      [`${U}-8-packaging`]: BAGGED,
    });
    expect((await orderPipeline(input)).bagged).toBe(true);
    expect(waitConfig(waits, `${U}-2-automated-reviewing`)).toMatchObject({
      role: ROLE.AUTOMATED_REVIEWING,
      description: `${U} needs automated reviewing: spaghetti`,
      metadata: { ...FACETS, stoppedAt: 'printing' },
      lookups: [ROUTE_REF],
    });
    expect(waitConfig(waits, `${U}-3-prioritizing`)).toMatchObject({
      role: ROLE.PRIORITIZING,
      subtype: ESCALATION_SUBTYPE.UNIT,
      priority: 2,
      metadata: { ownerId: U, salesOrderId: SALES_ORDER_ID, printers: 1, ...PROFILE, line: LINE, reprint: true },
    });
    expect(waitConfig(waits, `${U}-4-printing`).metadata).toMatchObject({ serialNumber: 'PRN-002', attempt: 2, priority: 2 });
  });

  it('asks again as the same attempt when its reservation lapsed', async () => {
    scriptWaits(waits, {
      [`${U}-1-printing`]: { outcome: OUTCOME.UNRESERVED, code: 'PRN-001 was not free' },
      [`${U}-2-prioritizing`]: { line: LINE, printers: ['PRN-003'] },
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
      [`${U}-6-automated-reviewing`]: { next: 'edging' },
      [`${U}-7-edging`]: DONE,
      [`${U}-8-inspecting`]: DONE,
      [`${U}-9-packaging`]: BAGGED,
    });
    expect((await orderPipeline(input)).bagged).toBe(true);
    expect(waitConfig(waits, `${U}-6-automated-reviewing`)).toMatchObject({
      description: `${U} needs automated reviewing: fit`,
      metadata: { ...FACETS, stoppedAt: 'packaging', carrierId: 'PLT-7' },
      envelope: { formDefaults: { next: 'edging' } },
      lookups: [ROUTE_REF],
    });
    expect(waitKeys(waits).slice(6)).toEqual([`${U}-7-edging`, `${U}-8-inspecting`, `${U}-9-packaging`]);
  });

  it('prints again, through prioritizing, when the reviewer sends a rejected unit to printing', async () => {
    scriptWaits(waits, {
      ...happyPath(1),
      [`${U}-5-packaging`]: { $trigger: 'resolve', $accumulated: [], outcome: OUTCOME.REJECTED, reason: 'cosmetic', returnTo: 'printing' },
      [`${U}-6-automated-reviewing`]: { next: 'printing' },
      [`${U}-7-prioritizing`]: { line: LINE, printers: ['PRN-002'] },
      ...happyPath(8, 'PRN-002'),
      [`${U}-12-packaging`]: BAGGED,
    });
    expect((await orderPipeline(input)).bagged).toBe(true);
    expect(waitConfig(waits, `${U}-7-prioritizing`).metadata).toMatchObject({ reprint: true, line: LINE });
    expect(waitConfig(waits, `${U}-8-printing`).metadata).toMatchObject({ serialNumber: 'PRN-002', attempt: 2 });
  });

  it('posts the review again when it ends with no choice', async () => {
    scriptWaits(waits, {
      [`${U}-1-printing`]: { outcome: OUTCOME.FAILED, code: 'spaghetti' },
      [`${U}-2-automated-reviewing`]: false,
      [`${U}-3-automated-reviewing`]: { next: 'printing' },
      [`${U}-4-prioritizing`]: { line: LINE, printers: ['PRN-001'] },
      ...happyPath(5),
      [`${U}-9-packaging`]: BAGGED,
    });
    expect((await orderPipeline(input)).bagged).toBe(true);
    expect(waitConfig(waits, `${U}-3-automated-reviewing`)).toMatchObject({ description: `${U} needs automated reviewing: spaghetti`, metadata: { stoppedAt: 'printing' } });
  });

  it('asks a reviewer when packaging is answered without a bag scan or a rejection', async () => {
    scriptWaits(waits, {
      ...happyPath(1),
      [`${U}-5-packaging`]: { $trigger: 'resolve', $accumulated: [] },
      [`${U}-6-automated-reviewing`]: { next: 'packaging' },
      [`${U}-7-packaging`]: BAGGED,
    });
    expect((await orderPipeline(input)).bagged).toBe(true);
    expect(waitConfig(waits, `${U}-6-automated-reviewing`)).toMatchObject({
      role: ROLE.AUTOMATED_REVIEWING,
      description: `${U} needs automated reviewing: packaging was answered without a bag scan`,
      metadata: { ...FACETS, stoppedAt: 'packaging' },
    });
    expect(waitConfig(waits, `${U}-6-automated-reviewing`).envelope).toBeUndefined();
  });
});
