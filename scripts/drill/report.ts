export interface Check {
  name: string;
  pass: boolean;
  detail?: string;
}

export interface FaultReport {
  fault: string;
  about: string;
  leader?: string;
  metrics: Record<string, string | number>;
  checks: Check[];
  /** The fault could not be played or healed. */
  error?: string;
}

export const passed = (report: FaultReport) => !report.error && report.checks.every((c) => c.pass);

const width = (rows: string[]) => Math.max(...rows.map((r) => r.length));

/** One block per fault: its numbers, then each check. */
export function printReport(report: FaultReport): void {
  const lines = [`${report.fault}  ${passed(report) ? 'PASS' : 'FAIL'}`, `  ${report.about}`];
  const keys = [...(report.leader ? ['leader'] : []), ...Object.keys(report.metrics)];
  const pad = width(keys);
  if (report.leader) lines.push(`  ${'leader'.padEnd(pad)}  ${report.leader}`);
  for (const [key, value] of Object.entries(report.metrics)) lines.push(`  ${key.padEnd(pad)}  ${value}`);
  for (const check of report.checks) lines.push(`  ${check.pass ? 'pass' : 'FAIL'}  ${check.name}${check.detail ? `: ${check.detail}` : ''}`);
  if (report.error) lines.push(`  FAIL  ${report.error}`);
  console.log(`${lines.join('\n')}\n`);
}

/** The run's summary table, for docs/drill.md. */
export function printSummary(reports: FaultReport[]): void {
  console.log('| Fault | Result | Numbers |');
  console.log('|---|---|---|');
  for (const r of reports) {
    const numbers = Object.entries(r.metrics).map(([k, v]) => `${k}: ${v}`).join('; ');
    console.log(`| ${r.fault} | ${passed(r) ? 'pass' : 'fail'} | ${numbers} |`);
  }
}
