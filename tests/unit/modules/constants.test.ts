import { describe, expect, it } from 'vitest';

import {
  ASSET, BOT, CLOUD_ROLE, ESCALATION_STATUS, ESCALATION_SUBTYPE, ESCALATION_TYPE, LOG_EVENTS, ORDER_STATUS, REPORT_STATE, ROLE,
  ROUTE_STATUS, SCAN_SCHEME, TASK_QUEUE, TRIGGER, WORKFLOW,
  collateKey, manufacturingKey, prioritizeKey, reportClosedKey, routeKey, storyRunId, unitIdOf, unitWorkflowId,
} from '../../../src/modules/constants';

describe('key builders', () => {
  it('builds one route key per line of an order', () => {
    expect(routeKey.print('A-1042')).toBe('A-1042-print');
    expect(routeKey.lens('A-1042')).toBe('A-1042-lens');
  });

  it('names each unit of an order by its copy number', () => {
    expect(unitIdOf('A-1042', 1)).toBe('A-1042-1');
    expect(unitIdOf('A-1042', 2)).not.toBe(unitIdOf('A-1042', 1));
  });

  it("builds a unit's run id under its sales order's run", () => {
    expect(unitWorkflowId('esc-1', 'A-1042-1')).toBe('esc-1-A-1042-1');
  });

  it("builds the sales order's bag key and reservation key", () => {
    expect(collateKey('S-1001')).toBe('collate-S-1001');
    expect(prioritizeKey('S-1001')).toBe('prioritize-S-1001');
  });

  it('builds the report-closed key from the escalation id', () => {
    expect(reportClosedKey('esc-1')).toBe('report-closed-esc-1');
  });

  it('builds the cloud signal key and the story run id from the sales order id', () => {
    expect(manufacturingKey('S-1001')).toBe('manufacturing-S-1001');
    expect(storyRunId('S-1001')).toBe('story-S-1001');
  });

  it('gives each wait of one sales order its own key', () => {
    const keys = [collateKey('S-1001'), prioritizeKey('S-1001'), manufacturingKey('S-1001'), reportClosedKey('S-1001')];
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('constant groups', () => {
  const groups = {
    ASSET, BOT, CLOUD_ROLE, ESCALATION_STATUS, ESCALATION_SUBTYPE, ESCALATION_TYPE, LOG_EVENTS, ORDER_STATUS, REPORT_STATE, ROLE,
    ROUTE_STATUS, TRIGGER, WORKFLOW,
  };

  it.each(Object.entries(groups))('%s holds distinct, non-empty strings', (_name, group) => {
    const values = Object.values(group);
    expect(values.every((value) => typeof value === 'string' && value.length > 0)).toBe(true);
    expect(new Set(values).size).toBe(values.length);
  });

  it('names the cloud queue, the task queue and the workflows', () => {
    expect(CLOUD_ROLE.MANUFACTURING).toBe('manufacturing');
    expect(TASK_QUEUE).toBe('manufacturing');
    expect(WORKFLOW).toEqual({
      SALES_ORDER_PIPELINE: 'salesOrderPipeline', ORDER_PIPELINE: 'orderPipeline', MANUAL_ORDER: 'manualOrder', MANUAL_PRINT: 'manualPrint', PROVISION_MACHINE: 'provisionMachine', PRINTER_TWIN: 'printerTwin',
      GANTRY_TWIN: 'gantryTwin', STATION_TWIN: 'stationTwin', PLATE_IN: 'plateIn', PLATE_OUT: 'plateOut', PLATE_NOTE: 'plateNote',
      FLOOR_TRIAL: 'floorTrial', FLOOR_TRIAL_SUITE: 'floorTrialSuite', MATERIAL_IN: 'materialIn', MATERIAL_OUT: 'materialOut', REGISTER_LINER: 'registerLiner',
      GANTRY_UNLOAD: 'gantryUnload', GANTRY_EXIT: 'gantryExit', GANTRY_STATE: 'gantryState',
    });
  });

  it('names the files of an order', () => {
    expect(ASSET).toEqual({ FRAME: 'frame', PRESCRIPTION: 'prescription' });
  });

  it('gives each scan scheme its own version', () => {
    const versions = Object.values(SCAN_SCHEME);
    expect(new Set(versions).size).toBe(versions.length);
  });

  it('names the report states the workflow branches on', () => {
    expect(Object.keys(REPORT_STATE).sort()).toEqual(['CLOSED', 'REFUSED', 'RESOLVED', 'UNREACHABLE']);
  });
});
