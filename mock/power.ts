import type { MachineLink } from '@hotmeshio/long-tail';

import { CONVEYOR_TOPIC_ROOT } from '../src/floor/conveyor';
import { log } from '../src/lib/logger';
import { LOG_EVENTS } from '../src/modules/constants';

/**
 * Each mock machine's power switch: `off` on `sim/v1/<site>/power/<machineId>`
 * cuts its power, as a breaker would, and `on` brings it back. A printer's own
 * broker goes with it. A real machine never reads it; the failover drill uses
 * it to take one machine away.
 */
export const powerTopic = (siteId: string, machineId: string) => `${CONVEYOR_TOPIC_ROOT}/${siteId}/power/${machineId}`;

export const POWER = { ON: 'on', OFF: 'off' } as const;
type PowerState = typeof POWER[keyof typeof POWER];

interface Powered {
  readonly machineId: string;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export class PowerSwitch {
  private readonly off = new Set<string>();
  private work: Promise<void> = Promise.resolve();

  constructor(private readonly siteId: string, private readonly machines: readonly Powered[]) {}

  async start(link: MachineLink): Promise<void> {
    const will = { topic: `${CONVEYOR_TOPIC_ROOT}/${this.siteId}/power-switch/floor`, payload: 'offline', retain: false };
    await link.connect({ clientId: `${this.siteId}-floor-power`, will });
    await link.subscribe(powerTopic(this.siteId, '+'), (msg) => void this.receive(msg.topic, msg.payload));
  }

  /** Turns run one at a time, in the order they arrive. */
  receive(topic: string, payload: string): Promise<void> {
    const machine = this.machines.find((m) => m.machineId === topic.split('/').pop());
    if (!machine || (payload !== POWER.ON && payload !== POWER.OFF)) return this.work;
    this.work = this.work.then(() => this.turn(machine, payload)).catch((err) => {
      log(LOG_EVENTS.MACHINE_POWER_FAILED, { machineId: machine.machineId, power: payload, error: err instanceof Error ? err.message : String(err) });
    });
    return this.work;
  }

  private async turn(machine: Powered, power: PowerState): Promise<void> {
    const isOff = this.off.has(machine.machineId);
    if (power === POWER.OFF && !isOff) {
      this.off.add(machine.machineId);
      await machine.stop();
      log(LOG_EVENTS.MACHINE_POWERED_OFF, { machineId: machine.machineId });
    } else if (power === POWER.ON && isOff) {
      // A machine that fails to start stays off, so the next on tries again.
      await machine.start();
      this.off.delete(machine.machineId);
      log(LOG_EVENTS.MACHINE_POWERED_ON, { machineId: machine.machineId });
    }
  }
}
