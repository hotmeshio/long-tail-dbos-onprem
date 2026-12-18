import type { Machines } from '@hotmeshio/long-tail';

import { answerMaterial, removeMaterial } from '../activities/materials/glue';
import { MESSAGE } from '../fleets/spec/protocol';
import { HANDLER } from '../modules/constants';
import { messageOf } from './plates';

/**
 * A station's glue loads, taken in place: a liner scanned into a bay is
 * answered from its registration, and a liner taken out clears its bay.
 */
export const materialHandlers: Readonly<Record<string, Machines.MachineHandler>> = {
  [HANDLER.MATERIAL_IN]: async (input) => ({ answer: { args: await answerMaterial(messageOf(input)), op: MESSAGE.INPUT_MATERIAL_RECEIVED_ACK } }),
  [HANDLER.MATERIAL_OUT]: async (input) => {
    await removeMaterial(messageOf(input));
    return { recorded: true };
  },
};
