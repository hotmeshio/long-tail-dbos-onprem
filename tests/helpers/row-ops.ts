import type { LineCodec } from '../../src/fleets/command-codec';

export interface RowOpForm {
  type: string;
  description: string;
  properties: Record<string, Record<string, unknown>>;
  required: string[];
}

/** The names of the commands a codec declares as its own, in order. */
export const rowOpNames = (codec: Pick<LineCodec, 'rowOps'>): string[] =>
  (codec.rowOps ?? []).map((entry) => (typeof entry === 'string' ? entry : entry.op));

/** The form a codec declares for one of its own commands. */
export function rowOpForm(codec: Pick<LineCodec, 'rowOps'>, op: string): RowOpForm {
  const entry = (codec.rowOps ?? []).find((candidate) => typeof candidate !== 'string' && candidate.op === op);
  if (!entry || typeof entry === 'string' || !entry.args) throw new Error(`no form for ${op}`);
  return entry.args as unknown as RowOpForm;
}
