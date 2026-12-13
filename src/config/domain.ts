import type { DomainDictionary } from '@hotmeshio/long-tail';

import { CELLS, FILAMENTS, NOZZLES } from './machine-settings';
import { ROLE, WORKFLOW } from '../modules/constants';

/**
 * The site's words for its floor, mapped to Long Tail's roles, workflows and
 * facets. MCP clients read it in the server's instructions and through
 * get_domain_context, so an agent working the line as its controller knows
 * which rows are which and how to act on them.
 */
export const SITE_DOMAIN: DomainDictionary = {
  name: 'Acme frame site',
  version: '1',
  overview: [
    'A factory site that prints eyeglass frames and finishes them on one line. A sales order claimed from the cloud becomes one unit per frame;',
    'each unit is printed on a reserved printer, its plate is lifted off by the gantry, and it rides mounting, edging and inspecting to packaging, where it is scanned into its sales order\'s bag.',
    'Every machine has a twin: a workflow that parks one escalation per state the machine is in (its state row) and one per job it sends the machine (its job row).',
    'People step in on a machine through its state row, and sign it back from servicing with its settings as they are now.',
  ].join(' '),
  terms: [
    { term: 'printer', kind: 'entity', maps_to: { roles: [ROLE.PRINTER, ROLE.PRINT_SERVICING] }, idFacet: 'serialNumber', guidance: 'A frame printer, found by its serial number. Its state row is the pending row in role printer whose type is machine-watch; act on that row, never on its job rows.' },
    { term: 'gantry', kind: 'entity', maps_to: { roles: [ROLE.GANTRY, ROLE.GANTRY_SERVICING] }, idFacet: 'serialNumber', guidance: 'The plate gantry over a line\'s printer row; one per line. It lifts printed plates off and seats blank ones.' },
    { term: 'station', aliases: ['mounter', 'edger', 'inspector'], kind: 'entity', maps_to: { roles: [ROLE.STATION, ROLE.STATION_SERVICING] }, idFacet: 'serialNumber', guidance: 'A finishing station: mounting, edging or inspecting.' },
    { term: 'unit', aliases: ['frame'], kind: 'entity', maps_to: { roles: [ROLE.PRINTING, ROLE.MOUNTING, ROLE.EDGING, ROLE.INSPECTING, ROLE.PACKAGING] }, idFacet: 'unitId', guidance: 'One frame of a sales order, found by its unitId, such as A-3008-1.' },
    { term: 'plate', aliases: ['carrier'], kind: 'entity', idFacet: 'carrierId', guidance: 'The build plate a unit rides on from the printer to packaging, found by its carrierId.' },
    { term: 'sales order', kind: 'entity', maps_to: { roles: [ROLE.COLLATING] }, idFacet: 'salesOrderId', guidance: 'An order of several units claimed from the cloud. Its bag collects its units; when the bag closes the site reports to the cloud.' },

    { term: 'printer row', aliases: ['print queue'], kind: 'role', maps_to: { role: ROLE.PRINTER }, guidance: 'Every printer\'s state and job rows. A state row (machine-watch) carries the Step in form.' },
    { term: 'print servicing', kind: 'role', maps_to: { role: ROLE.PRINT_SERVICING }, guidance: 'Printers out of service. A person signs each one back with what is on its bed and its settings.' },
    { term: 'gantry servicing', kind: 'role', maps_to: { role: ROLE.GANTRY_SERVICING }, guidance: 'The gantry out of service. Printers on its line wait until it is signed back.' },
    { term: 'station servicing', kind: 'role', maps_to: { role: ROLE.STATION_SERVICING }, guidance: 'A station stopped on a fatal alarm. Its plates wait on the conveyor until it is signed back.' },
    { term: 'harvesting', kind: 'role', maps_to: { role: ROLE.HARVESTING }, guidance: 'Printers whose printed plate needs lifting off. The gantry broker sends the line\'s gantry; a person can claim one and close it with the blank plate they set.' },
    { term: 'plating', kind: 'role', maps_to: { role: ROLE.PLATING }, guidance: 'Printers that need a blank plate.' },
    { term: 'prioritizing', kind: 'role', maps_to: { role: ROLE.PRIORITIZING }, guidance: 'Demand for printers. The broker reserves printers all or none, on one line, by model, filament and nozzle.' },
    { term: 'reviewer', kind: 'role', maps_to: { role: ROLE.REVIEWER }, guidance: 'Units stopped by a fault. A person decides where each goes next.' },
    { term: 'packaging', kind: 'role', maps_to: { role: ROLE.PACKAGING }, guidance: 'Units at final inspection, scanned into their sales order\'s bag or turned back.' },

    { term: 'twin', kind: 'workflow', maps_to: { workflow: WORKFLOW.PRINTER_TWIN }, id_convention: 'twin-<machineId>, then twin-<machineId>-g<N> for each later generation', guidance: 'Each machine\'s twin (printerTwin, gantryTwin, stationTwin) runs as long as the machine is on the floor. Cancelling its open state row ends it.' },
    { term: 'provision a machine', aliases: ['add a printer', 'onboard a machine'], kind: 'workflow', maps_to: { workflow: WORKFLOW.PROVISION_MACHINE }, guidance: 'Adds a machine to its fleet with its line, cell and settings, and starts its twin. Running it again for a machine already on the floor changes nothing.' },
    { term: 'sales order run', kind: 'workflow', maps_to: { workflow: WORKFLOW.SALES_ORDER_PIPELINE }, guidance: 'One per sales order: reserves printers, starts one order run per unit, collects the bag, and reports to the cloud.' },
    { term: 'order run', kind: 'workflow', maps_to: { workflow: WORKFLOW.ORDER_PIPELINE }, id_convention: '<runId>-<unitId>', guidance: 'One per unit: printing, the stations, packaging.' },
    { term: 'floor trial', kind: 'workflow', maps_to: { workflow: WORKFLOW.FLOOR_TRIAL }, guidance: 'A sales order on the mock floor with programmed faults. Its result is the trial\'s report. floorTrialSuite runs every flavor.' },

    { term: 'line', kind: 'facet', maps_to: { facet: 'line' }, guidance: 'The production line a machine serves, stamped on its rows from the registry.' },
    { term: 'cell', kind: 'facet', maps_to: { facet: 'cell' }, values: CELLS.map((c) => c.value), guidance: 'The cell a machine works in, for a purpose. A cell can span fleets.' },
    { term: 'position', kind: 'facet', maps_to: { facet: 'position' }, guidance: 'A printer\'s place in its line\'s row, counted from 1. No two printers on a line share one.' },
    { term: 'filament', kind: 'facet', maps_to: { facet: 'filament' }, values: [...FILAMENTS], guidance: 'The material loaded on a printer.' },
    { term: 'nozzle', kind: 'facet', maps_to: { facet: 'nozzle' }, values: [...NOZZLES], guidance: 'The nozzle fitted on a printer, in millimetres.' },
    { term: 'model', kind: 'facet', maps_to: { facet: 'model' }, guidance: 'A printer\'s model; demand asks for printers by model.' },
    { term: 'serial number', kind: 'facet', maps_to: { facet: 'serialNumber' }, guidance: 'What a machine\'s label reads.' },
    { term: 'unit id', kind: 'facet', maps_to: { facet: 'unitId' }, guidance: 'A unit\'s id: its sales order item and its number.' },

    { term: 'send home', kind: 'action', maps_to: { verb: 'resolve', role: ROLE.PRINTER }, guidance: 'Claim the printer\'s state row and resolve it with Step in: action send-home and a reason. The printer leaves the pool for print servicing; a print in progress prints again elsewhere.' },
    { term: 'send to servicing', kind: 'action', maps_to: { verb: 'resolve', role: ROLE.GANTRY }, guidance: 'Claim the gantry\'s waiting row and resolve it with Step in: action send-to-servicing and a reason. It can be sent only while waiting between actions.' },
    { term: 'sign back', kind: 'action', maps_to: { verb: 'resolve', role: ROLE.PRINT_SERVICING }, guidance: 'Claim the machine\'s servicing row and resolve it with its settings: change only what changed. A refused change, such as a position already taken, comes back as a new servicing row with the reason.' },
    { term: 'move a printer', kind: 'action', maps_to: { verb: 'resolve', role: ROLE.PRINT_SERVICING }, guidance: 'Send it home, then sign it back with its new line, position and cell. Its next rows carry them, and its new line\'s gantry and orders take it.' },
    { term: 'pack a unit', kind: 'action', guidance: 'Scan 12:0:<unitId> to hold the unit, then 14:0:<salesOrderId> to put it in its sales order\'s bag.' },

    { term: 'state row', kind: 'rule', guidance: 'Every machine action has two rows: the machine\'s state (type machine-watch, which nobody claims until stepping in) and the job sent to it (type handoff, claimed by the gateway). Act on the state row; leave job rows to the gateway.' },
    { term: 'waiting is healthy', kind: 'rule', guidance: 'An idle printer or a waiting gantry is a pending row by design, not a stall.' },
  ],
  runbooks: [
    { name: 'add a printer', steps: ['Invoke provisionMachine with fleetId printer, its machineId, serialNumber, line, position, cell, model, filament and nozzle.', 'Find it with list_machines and tags { line } : its state is plating, then idling once the gantry seats a blank plate.'] },
    { name: 'take a printer out of service', steps: ['Find its state row: find_escalations with role printer, type machine-watch and facets { serialNumber }.', 'Claim it, then resolve it with { action: "send-home", reason, note }.', 'Its servicing row opens in print-servicing.'] },
    { name: 'move a printer', steps: ['Take it out of service.', 'Claim its print-servicing row and resolve it with its new line, position and cell, and the plate on its bed.', 'If the row comes back with a refusal, choose a free position and resolve the new row.', 'get_machine shows its new facts; list_machines with tags { line } shows it on its new line.'] },
    { name: 'is the line healthy', steps: ['list_machines with attention true.', 'For each machine, find_escalations with facets { serialNumber } and status pending to read its state and open rows.'] },
    { name: 'where is this unit', steps: ['find_escalations with facets { unitId } and status pending: its role is where it is now.'] },
    { name: 'run a floor trial', steps: ['Invoke floorTrial with a flavor, or floorTrialSuite with flavors [] for every flavor.', 'Read the result for its verdict and each unit\'s path.'] },
  ],
};
