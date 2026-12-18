import type { Machines } from '@hotmeshio/long-tail';

import { exitFromNest, nestFromUnload, settleReported } from '../activities/gantry';
import { HANDLER } from '../modules/constants';
import { messageOf } from './plates';

/**
 * The gantry's nest, kept in place: a plate taken off a printer joins the
 * site's record of it, a plate set on the outfeed leaves the
 * site's record, and a state the gantry sends unasked, after every BIRTH,
 * is reconciled with it.
 */
export const gantryHandlers: Readonly<Record<string, Machines.MachineHandler>> = {
  [HANDLER.GANTRY_UNLOAD]: async (input) => {
    await nestFromUnload(messageOf(input));
    return { recorded: true };
  },
  [HANDLER.GANTRY_EXIT]: async (input) => {
    await exitFromNest(messageOf(input));
    return { recorded: true };
  },
  [HANDLER.GANTRY_STATE]: async (input) => {
    await settleReported(messageOf(input));
    return { recorded: true };
  },
};
