/** One command a family of machines takes. */
export interface FleetCommand {
  op: string;
  /** What the machine does with it, as the dashboard's command form says it. */
  does: string;
  /** The args it reads, as JSON Schema properties. The command form draws its fields from them. */
  args?: Record<string, Record<string, unknown>>;
  /** The args it cannot run without. */
  required?: readonly string[];
  /** The machine answers it, and the answer resolves the command's row. Otherwise it is sent once and done. */
  reply?: boolean;
}

/** Every command a family of machines may be sent. */
export interface FleetCommands {
  /** The line protocol's control ops the machines have. */
  controls: readonly FleetCommand[];
  /** Commands of the machines' own. */
  own: readonly FleetCommand[];
}
