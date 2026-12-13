import { describe, expect, it } from 'vitest';

import { SITE_DOMAIN } from '../../../src/config/domain';
import { roles } from '../../../src/config/roles';
import { WORKFLOW } from '../../../src/modules/constants';

// The site's dictionary names only roles and workflows the site declares, so
// an MCP client that reads it can act on every term.

const roleNames = new Set(roles.map((r) => r.role));
const workflows = new Set<string>(Object.values(WORKFLOW));

describe('the site\'s domain dictionary', () => {
  it('maps every role it names to a role the site declares', () => {
    for (const term of SITE_DOMAIN.terms ?? []) {
      for (const role of [term.maps_to?.role, ...(term.maps_to?.roles ?? [])].filter(Boolean)) {
        expect(roleNames.has(role!), `${term.term}: ${role}`).toBe(true);
      }
    }
  });

  it('maps every workflow it names to one the site registers', () => {
    for (const term of SITE_DOMAIN.terms ?? []) if (term.maps_to?.workflow) expect(workflows.has(term.maps_to.workflow), term.term).toBe(true);
  });

  it('gives every term guidance and every runbook steps, and names each term once', () => {
    const names = (SITE_DOMAIN.terms ?? []).map((t) => t.term);
    expect(new Set(names).size).toBe(names.length);
    for (const term of SITE_DOMAIN.terms ?? []) expect(term.guidance.length).toBeGreaterThan(10);
    for (const runbook of SITE_DOMAIN.runbooks ?? []) expect(runbook.steps.length).toBeGreaterThan(0);
    expect(SITE_DOMAIN.runbooks!.map((r) => r.name)).toEqual(expect.arrayContaining(['move a printer', 'take a printer out of service', 'add a printer']));
  });
});
