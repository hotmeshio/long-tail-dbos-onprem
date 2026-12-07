/** A printer the gantry is asked to visit. */
export interface GantryStop {
  id: string;
  position: number;
  waitingSince: string;
}

/**
 * The gantry's next stop: it heads for the printer waiting longest and serves
 * the nearest printer on the way there first.
 */
export function nextStop<T extends GantryStop>(gantryPosition: number, stops: T[]): T | null {
  if (!stops.length) return null;
  const target = stops.reduce((longest, stop) => (stop.waitingSince < longest.waitingSince ? stop : longest));
  const low = Math.min(gantryPosition, target.position);
  const high = Math.max(gantryPosition, target.position);
  const distance = (stop: T) => Math.abs(stop.position - gantryPosition);
  return stops
    .filter((stop) => stop.position >= low && stop.position <= high)
    .reduce((nearest, stop) => {
      const closer = distance(stop) - distance(nearest);
      if (closer < 0) return stop;
      return closer === 0 && stop.waitingSince < nearest.waitingSince ? stop : nearest;
    });
}
