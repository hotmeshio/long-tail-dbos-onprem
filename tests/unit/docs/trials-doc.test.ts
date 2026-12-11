import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { FAULTS, FLAVORS } from '../../../src/trials';

const doc = readFileSync(join(process.cwd(), 'docs/trials.md'), 'utf8');

describe('docs/trials.md', () => {
  it('lists every fault as the catalog declares it', () => {
    for (const fault of FAULTS) {
      expect(doc, fault.id).toContain(`| ${fault.label} | \`${fault.id}\` | ${fault.emits} | ${fault.impact} | ${fault.route} | ${fault.recovery} |`);
    }
  });

  it('lists every flavor as it reads', () => {
    for (const flavor of FLAVORS) expect(doc, flavor.name).toContain(`| \`${flavor.name}\` | ${flavor.label} | ${flavor.summary} |`);
  });
});
