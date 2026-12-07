import { describe, expect, it } from 'vitest';

import { nextStop, type GantryStop } from '../../../../src/brokers/gantry/next-stop';

const stop = (id: string, position: number, second: number): GantryStop => ({
  id,
  position,
  waitingSince: `2026-01-01T00:00:${String(second).padStart(2, '0')}Z`,
});

const chosen = (gantryPosition: number, stops: GantryStop[]) => nextStop(gantryPosition, stops)?.id;

describe('nextStop', () => {
  it('has no stop when no printer waits', () => {
    expect(nextStop(1, [])).toBeNull();
  });

  it('goes to the only printer waiting', () => {
    const only = stop('a', 3, 1);
    expect(nextStop(1, [only])).toBe(only);
  });

  it('heads for the printer waiting longest when nothing is on the way', () => {
    expect(chosen(2, [stop('a', 1, 5), stop('b', 3, 1)])).toBe('b');
  });

  it('serves the nearest printer on the way to the one waiting longest', () => {
    expect(chosen(1, [stop('far', 5, 1), stop('mid', 3, 9), stop('near', 2, 8)])).toBe('near');
  });

  it('passes over a nearer printer that is the other way', () => {
    expect(chosen(3, [stop('target', 5, 1), stop('behind', 2, 9)])).toBe('target');
  });

  it('counts the printer under the gantry as on the way', () => {
    expect(chosen(2, [stop('target', 4, 1), stop('here', 2, 9)])).toBe('here');
  });

  it('works toward a lower position as it does toward a higher one', () => {
    expect(chosen(5, [stop('target', 1, 1), stop('mid', 3, 9), stop('past', 6, 2)])).toBe('mid');
  });

  it('breaks a tie on distance by the longer wait', () => {
    expect(chosen(3, [stop('late', 4, 9), stop('early', 4, 2), stop('target', 5, 1)])).toBe('early');
    expect(chosen(3, [stop('early', 4, 2), stop('late', 4, 9), stop('target', 5, 1)])).toBe('early');
  });

  it('returns the stop it was given, with its own fields', () => {
    const row = { ...stop('a', 2, 1), machineId: 'p1s-02' };
    expect(nextStop(1, [row])?.machineId).toBe('p1s-02');
  });
});
