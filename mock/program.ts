import type { MachineLink } from '@hotmeshio/long-tail';

import { CONVEYOR_TOPIC_ROOT } from '../src/floor/conveyor';
import { log } from '../src/lib/logger';
import { LOG_EVENTS } from '../src/modules/constants';
import { strikes, trialTopics, type Area, type Pace, type TrialProgram, type Try } from '../src/trials';

/**
 * The trials running on the floor, as the mock machines read them. A trial
 * retains its program on `sim/v1/<site>/trials/<salesOrderId>` and clears it
 * when it ends. Every machine asks here, by unit, whether a fault strikes and
 * how fast to work; a unit no trial names runs clean at the floor's pace.
 */
export class Programs {
  private readonly bySalesOrder = new Map<string, TrialProgram>();
  private readonly byUnit = new Map<string, TrialProgram>();
  private readonly tries = new Map<string, number>();

  constructor(private readonly siteId: string) {}

  /** Follow every trial's program on the broker. */
  async start(link: MachineLink): Promise<void> {
    const will = { topic: `${CONVEYOR_TOPIC_ROOT}/${this.siteId}/trial-programs/floor`, payload: 'offline', retain: false };
    await link.connect({ clientId: `${this.siteId}-floor-programs`, will });
    await link.subscribe(trialTopics(this.siteId), (msg) => this.receive(msg.topic, msg.payload));
  }

  /** A program arrived, or a trial cleared its own. */
  receive(topic: string, payload: string): void {
    const salesOrderId = topic.split('/').pop() ?? '';
    if (!payload) return this.drop(salesOrderId);
    try {
      this.take(JSON.parse(payload) as TrialProgram);
    } catch {
      /* not a program */
    }
  }

  take(program: TrialProgram): void {
    this.drop(program.salesOrderId);
    this.bySalesOrder.set(program.salesOrderId, program);
    for (const unitId of program.units) this.byUnit.set(unitId, program);
    log(LOG_EVENTS.TRIAL_PROGRAM_TAKEN, { trialId: program.trialId, flavor: program.flavor, units: program.units.length });
  }

  drop(salesOrderId: string): void {
    const program = this.bySalesOrder.get(salesOrderId);
    if (!program) return;
    this.bySalesOrder.delete(salesOrderId);
    for (const unitId of program.units) this.byUnit.delete(unitId);
  }

  /** The trial a unit belongs to. */
  of(unitId: string | null | undefined): TrialProgram | undefined {
    return unitId ? this.byUnit.get(unitId) : undefined;
  }

  /** Count one more try: 1 the first time this key is seen, then 2, 3. */
  next(...key: string[]): number {
    const id = key.join('|');
    const count = (this.tries.get(id) ?? 0) + 1;
    this.tries.set(id, count);
    return count;
  }

  /** The fault that strikes this try of a unit, or null when no trial names the unit or none strikes. */
  strike(area: Area, tried: Try): string | null {
    const program = this.of(tried.unitId);
    const fault = program ? strikes(program, area, tried) : null;
    if (fault) log(LOG_EVENTS.TRIAL_FAULT_STRUCK, { trialId: program!.trialId, area, fault, ...tried });
    return fault;
  }

  /** The unit's trial pace, when its trial sets one. */
  pace(unitId: string | null | undefined): Pace | undefined {
    return this.of(unitId)?.pace;
  }
}
