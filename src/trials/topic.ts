import { CONVEYOR_TOPIC_ROOT } from '../floor/conveyor';

/**
 * Where a trial's program waits for the mock machines, retained until the
 * trial ends: `sim/v1/site-1/trials/T-4F2A9C`. A real machine never reads it;
 * on the mock floor each machine decides its own faults from it.
 */
export const trialTopic = (siteId: string, salesOrderId: string) => `${CONVEYOR_TOPIC_ROOT}/${siteId}/trials/${salesOrderId}`;

/** Every trial's program, for a machine subscribing to all of them. */
export const trialTopics = (siteId: string) => `${CONVEYOR_TOPIC_ROOT}/${siteId}/trials/+`;
