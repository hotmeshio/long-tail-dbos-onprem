// What the site's role declarations share.

export const ENTITY = { FACET: 'serialNumber', BY_SUBTYPE: 'subtype', BY_ROLE: 'role' } as const;
export const UNIT = { entity_facet: 'unitId', entity_state_source: ENTITY.BY_ROLE } as const;

/** One step of the floor sequence on the Pace Board: its prior step and its targets. */
export const step = (after: string | null, slaMinutes: number, perHour: number, workers = 1) => ({
  ops_visible: true,
  ...(after ? { parent_role: after } : {}),
  sla_minutes: slaMinutes,
  target_per_hour: perHour,
  worker_count: workers,
  priority_threshold_minutes: slaMinutes,
});

/** A portal row: how many rows wait in a queue, opening the queue. */
export const waiting = (label: string, role: string) => ({
  label,
  url: `/escalations/available?role=${role}&view=table&layout=compact`,
  badge: true,
});
