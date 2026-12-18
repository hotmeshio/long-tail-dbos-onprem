import { ROLE } from '../modules/constants';
import type { ManualStation } from '../modules/manual-line';
import type { CheckItem, Lookup } from './lookup';

/** One add-on an order may carry: its slug on the order, its name, what a person checks, and the stations that check it. */
export interface AddOn {
  id: string;
  label: string;
  check: string;
  checkAt: ManualStation[];
}

/**
 * The add-ons the site makes: embellishments added to a frame while it prints.
 * An order names its add-ons by slug, and every unit of the order carries
 * them. Read as `lookup.addons`; each row embeds only the checks its own
 * order needs.
 */
export const ADDONS: Lookup<{ items: AddOn[] }> = {
  domain: 'catalog',
  key: 'addons',
  as: 'addons',
  data: {
    items: [
      { id: 'temple-engraving', label: 'Temple engraving', check: 'Engraving is crisp and spelled as ordered on the left temple', checkAt: [ROLE.QUALITY_INSPECTING] },
      { id: 'color-inlay', label: 'Two-color inlay', check: 'Inlay color is even and flush with the frame front', checkAt: [ROLE.QUALITY_INSPECTING] },
      { id: 'textured-finish', label: 'Textured finish', check: 'Texture covers the frame front with no smooth patches', checkAt: [ROLE.HAND_TRIMMING, ROLE.QUALITY_INSPECTING] },
      { id: 'logo-emboss', label: 'Embossed logo', check: 'Logo is raised and centered on the right temple', checkAt: [ROLE.QUALITY_INSPECTING] },
    ],
  },
};

/** The slugs an order may name. */
export const ADDON_IDS: readonly string[] = ADDONS.data.items.map((addOn) => addOn.id);

/** One order of a set: its id, how many frames it makes, and the add-ons they carry. */
export interface OrderAddOns { orderId: string; frames: number; addons: string[] }

const framesOf = (count: number) => `${count} ${count === 1 ? 'frame' : 'frames'}`;

/**
 * The add-on checks a station asks for on one set: one per order and add-on
 * the station checks, labelled from the catalog the set pinned, in catalog
 * order. An add-on the catalog no longer names is checked at every station, by
 * its slug, so it is never dropped.
 */
export function addOnChecks(orders: OrderAddOns[], catalog: AddOn[], station: ManualStation): CheckItem[] {
  const known = new Map(catalog.map((addOn) => [addOn.id, addOn]));
  return orders.flatMap(({ orderId, frames, addons }) => {
    const named = new Set(addons);
    const listed = catalog.filter((addOn) => named.has(addOn.id) && addOn.checkAt.includes(station)).map((addOn) => ({ id: addOn.id, check: addOn.check }));
    const unknown = addons.filter((id) => !known.has(id)).map((id) => ({ id, check: `add-on ${id}` }));
    return [...listed, ...unknown].map(({ id, check }) => ({ id: `addon:${orderId}:${id}`, label: `${orderId} (${framesOf(frames)}): ${check}` }));
  });
}
