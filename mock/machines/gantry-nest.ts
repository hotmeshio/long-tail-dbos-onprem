import { NEST_CONTENT } from '../../src/fleets/spec';

type Content = typeof NEST_CONTENT[keyof typeof NEST_CONTENT];

/** What the gantry knows of a printed plate it unloaded: the plate and the action and print it came from. */
export interface PrintedPlate {
  carrierId: string | null;
  actionId: string | null;
  processJobId: string | null;
  productId: string | null;
}

/** One slot of the nest. */
export interface NestSlot extends PrintedPlate {
  slot: number;
  content: Content;
  unloadedAt: string | null;
  /** The order printed plates came in, so they leave in it. */
  seq: number;
}

export interface NestSettings {
  /** Slots in the nest. */
  slots: number;
  /** Blanks loaded at each refill; the slots left over stay empty, one of them for the plate a swap takes off. */
  blanksAfterRefill: number;
  /** Blanks left in the magazine. */
  magazine: number;
}

export const NEST_DEFAULTS: NestSettings = { slots: 6, blanksAfterRefill: 5, magazine: Number.POSITIVE_INFINITY };

const EMPTY: PrintedPlate = { carrierId: null, actionId: null, processJobId: null, productId: null };

/**
 * The gantry's nest: a few slots it carries plates in. A swap takes the printed
 * plate off the bed into an empty slot, then seats a blank from another, so a
 * nest of 6 refilled to 5 blanks swaps 5 times and comes back bare on the 6th.
 * Printed plates stay until the gantry releases them onto the outfeed, and a
 * refill brings the blanks back from the magazine.
 */
export class Nest {
  private readonly settings: NestSettings;
  private readonly slots: NestSlot[];
  private seq = 0;
  /** False after the gantry came back without its memory: its printed plates have no names until the site restores them. */
  known = true;

  constructor(settings: NestSettings, private readonly mintPlate: () => string) {
    this.settings = { ...settings };
    this.slots = Array.from({ length: settings.slots }, (_, i) => ({ slot: i + 1, content: NEST_CONTENT.EMPTY, unloadedAt: null, seq: 0, ...EMPTY }));
    this.refill();
  }

  get capacity(): number {
    return this.settings.slots;
  }

  get magazine(): number {
    return this.settings.magazine;
  }

  private of(content: Content): NestSlot[] {
    return this.slots.filter((slot) => slot.content === content);
  }

  free(): number {
    return this.of(NEST_CONTENT.EMPTY).length;
  }

  blanks(): number {
    return this.of(NEST_CONTENT.BLANK).length;
  }

  /** The printed plates, in the order they came off their printers. */
  printed(): NestSlot[] {
    return this.of(NEST_CONTENT.PRINTED).sort((a, b) => a.seq - b.seq);
  }

  /** The printed plate an unload took off goes into an empty slot. */
  takePrinted(plate: PrintedPlate, at = new Date()): NestSlot {
    const slot = this.of(NEST_CONTENT.EMPTY)[0];
    if (!slot) throw new Error('the nest has no empty slot');
    this.seq += 1;
    Object.assign(slot, plate, { content: NEST_CONTENT.PRINTED, unloadedAt: at.toISOString(), seq: this.seq });
    return { ...slot };
  }

  /** A blank comes out to be seated on a printer; its slot is left empty. */
  takeBlank(): string {
    const slot = this.of(NEST_CONTENT.BLANK)[0];
    if (!slot) throw new Error('the nest has no blank');
    const carrierId = slot.carrierId ?? this.mintPlate();
    Object.assign(slot, EMPTY, { content: NEST_CONTENT.EMPTY, unloadedAt: null, seq: 0 });
    return carrierId;
  }

  /** Every printed plate goes onto the outfeed, oldest first. */
  release(): NestSlot[] {
    const out = this.printed().map((slot) => ({ ...slot }));
    for (const slot of this.of(NEST_CONTENT.PRINTED)) Object.assign(slot, EMPTY, { content: NEST_CONTENT.EMPTY, unloadedAt: null, seq: 0 });
    return out;
  }

  /** Blanks from the magazine into empty slots, up to the refill level. Returns how many came in. */
  refill(): number {
    let added = 0;
    for (const slot of this.of(NEST_CONTENT.EMPTY)) {
      if (this.blanks() >= this.settings.blanksAfterRefill || this.settings.magazine <= 0) break;
      Object.assign(slot, EMPTY, { content: NEST_CONTENT.BLANK, carrierId: this.mintPlate() });
      this.settings.magazine -= 1;
      added += 1;
    }
    return added;
  }

  /** The gantry came back without its memory: the plates are where they were, but it no longer knows which they are. */
  forget(): void {
    for (const slot of this.slots) Object.assign(slot, EMPTY);
    this.known = false;
  }

  /** The site says which printed plates the nest holds, oldest first; they fill the nameless printed slots in order. */
  restore(plates: PrintedPlate[]): void {
    const nameless = this.printed().filter((slot) => !slot.carrierId);
    nameless.forEach((slot, i) => {
      const plate = plates[i];
      if (plate) Object.assign(this.slots[slot.slot - 1], plate);
    });
    this.known = true;
  }

  /** The nest as `gantry_state` says it, slot by slot. */
  summary(): Array<Record<string, unknown>> {
    return this.slots.map((slot) => ({
      slot: slot.slot,
      content: slot.content,
      carrier_id: slot.carrierId,
      ...(slot.content === NEST_CONTENT.PRINTED
        ? { action_id: slot.actionId, process_job_id: slot.processJobId, product_id: slot.productId, unloaded_at: slot.unloadedAt }
        : {}),
    }));
  }
}
