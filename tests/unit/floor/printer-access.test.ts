import { describe, expect, it } from 'vitest';

import { cachedFileUrl, parseMachineMap, printerAccess, printerLogin } from '../../../src/floor/printer-access';

const env = { BAMBU_HOSTS: '*:machines,p1s-02:192.168.1.41', BAMBU_FTPS_PORTS: 'p1s-01:9901', BAMBU_ACCESS_CODES: '*:code-a' };

describe('printerAccess', () => {
  it('reads a printer by name, else the default, with port 990 when unset', () => {
    expect(printerAccess('p1s-01', env)).toEqual({ host: 'machines', port: 9901, code: 'code-a' });
    expect(printerAccess('p1s-02', env)).toEqual({ host: '192.168.1.41', port: 990, code: 'code-a' });
  });

  it('throws when the site has no host, no code, or a bad port for the printer', () => {
    expect(() => printerAccess('p1s-01', {})).toThrow('BAMBU_HOSTS names no host for printer p1s-01');
    expect(() => printerAccess('p1s-01', { BAMBU_HOSTS: '*:h' })).toThrow('BAMBU_ACCESS_CODES names no access code for printer p1s-01');
    expect(() => printerAccess('p1s-01', { ...env, BAMBU_FTPS_PORTS: 'p1s-01:ninety' })).toThrow('BAMBU_FTPS_PORTS has no valid port for printer p1s-01: "ninety"');
  });

  it('gives a printer its port and code alone, for the printer that serves the card', () => {
    expect(printerLogin('p1s-01', { BAMBU_FTPS_PORTS: 'p1s-01:9901', BAMBU_ACCESS_CODES: '*:code-a' })).toEqual({ port: 9901, code: 'code-a' });
  });

  it('parses machine:value pairs and refuses a malformed one', () => {
    expect(parseMachineMap('X', ' a:1 , ,b:2:3')).toEqual({ a: '1', b: '2:3' });
    expect(() => parseMachineMap('X', 'a')).toThrow('X entries read machine:value, got "a"');
  });

  it('names a cached file as a print request does', () => {
    expect(cachedFileUrl('A-1042-1.gcode.3mf')).toBe('file:///sdcard/cache/A-1042-1.gcode.3mf');
  });
});
