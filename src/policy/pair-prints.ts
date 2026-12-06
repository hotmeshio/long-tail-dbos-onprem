/** An order that needs a frame printed. */
export interface PrintNeed {
  id: string;
  orderId: string;
  priority: number;
  attempt: number;
  createdAt: string;
  printerModel: string;
  filament: string;
  gcodeUrl: string;
  sha256: string;
}

/** A printer with a blank plate, on offer. */
export interface IdlePrinter {
  signalKey: string;
  botExternalId: string;
  serialNumber: string;
  printerModel: string;
  filament: string;
  idleSince: string;
}

export interface PrintPair {
  need: PrintNeed;
  printer: IdlePrinter;
}

const byUrgency = (a: PrintNeed, b: PrintNeed) =>
  a.priority - b.priority || b.attempt - a.attempt || a.createdAt.localeCompare(b.createdAt);

const fits = (need: PrintNeed, printer: IdlePrinter) =>
  need.printerModel === printer.printerModel && need.filament === printer.filament;

/**
 * Pair each need with a printer that fits it. The most urgent need chooses
 * first, a reprint ahead of a first print, and takes the printer idle longest.
 */
export function pairPrints(needs: PrintNeed[], printers: IdlePrinter[]): PrintPair[] {
  const free = [...printers].sort((a, b) => a.idleSince.localeCompare(b.idleSince));
  const pairs: PrintPair[] = [];
  for (const need of [...needs].sort(byUrgency)) {
    const at = free.findIndex((printer) => fits(need, printer));
    if (at < 0) continue;
    pairs.push({ need, printer: free.splice(at, 1)[0] });
  }
  return pairs;
}
