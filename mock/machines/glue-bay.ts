import { ACK_RESULT, MESSAGE } from '../../src/fleets/spec/protocol';

/** How a station sends one event about a liner. */
type SendLoad = (name: string, linerId: string, fields: Record<string, unknown>) => Promise<unknown>;

/** How long a station waits for the site's answer to a load before it scans the liner again. */
const RELOAD_MS = 10_000;

/**
 * A station's glue bay. The station scans its liner in when it starts and
 * dispenses only once the site accepts it, until the batch's time runs out. A
 * liner the site turns away, or a load it never answers, is scanned again.
 */
export class GlueBay {
  private validUntil = 0;
  private timer?: NodeJS.Timeout;

  constructor(private readonly bay: string, private readonly linerId: string, private readonly send: SendLoad, private readonly reloadMs = RELOAD_MS) {}

  /** Whether the station may dispense now. */
  get approved(): boolean {
    return Date.now() < this.validUntil;
  }

  /** Scan the liner into its bay, and again later unless the site accepts it. */
  async load(): Promise<void> {
    clearTimeout(this.timer);
    await this.send(MESSAGE.INPUT_MATERIAL_RECEIVED, this.linerId, {
      location_id: this.bay, scan_data: this.linerId, symbology: 'CODE_128', parser_version: '1',
      material_id: null, lot_number: null, quantity: null, unit_of_measure: null, material_rejected: null,
    });
    this.timer = setTimeout(() => void this.load(), this.reloadMs);
  }

  /** The site's answer to a load of this liner in this bay, which echoes both; true when the message was one. */
  answer(msg: Record<string, any>): boolean {
    if (msg?.message_name !== MESSAGE.INPUT_MATERIAL_RECEIVED_ACK || msg.carrier_id !== this.linerId || msg.location_id !== this.bay) return false;
    if (msg.result !== ACK_RESULT.ACCEPTED) return true;
    clearTimeout(this.timer);
    this.validUntil = Date.parse(msg.valid_until ?? '') || 0;
    return true;
  }

  stop(): void {
    clearTimeout(this.timer);
  }
}
