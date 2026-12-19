import { describe, expect, it } from 'vitest';

import { cachedFileUrl, parseMachineMap, printerAccess, printerBroker, printerFtps, printerLogin, printerMqttPort } from '../../../src/floor/printer-access';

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

describe('printerBroker', () => {
  it('logs in to the printer\'s own broker over TLS as bblp, on 8883 unless the site names a port', () => {
    expect(printerBroker('p1s-02', env)).toEqual({ url: 'mqtts://192.168.1.41:8883', protocolVersion: 4, username: 'bblp', password: 'code-a', verifyServer: 'none' });
    expect(printerMqttPort('p1s-01', { BAMBU_MQTT_PORTS: 'p1s-01:8801' })).toBe(8801);
  });

  it('adds the number a printer\'s id ends with to a base port, so many printers share one host', () => {
    expect(printerMqttPort('p1s-07', { BAMBU_MQTT_PORTS: '*:8800+' })).toBe(8807);
    expect(printerLogin('p1s-100', { BAMBU_FTPS_PORTS: '*:9900+', BAMBU_ACCESS_CODES: '*:c' }).port).toBe(10000);
    expect(printerMqttPort('p1s-02', { BAMBU_MQTT_PORTS: '*:8800+,p1s-02:9000' })).toBe(9000);
    expect(() => printerMqttPort('gantry', { BAMBU_MQTT_PORTS: '*:8800+' })).toThrow('BAMBU_MQTT_PORTS has no valid port for printer gantry: "8800+"');
  });

  it('numbers a printer named by its cubby by its rack position, for its ports and its access code', () => {
    const env = { BAMBU_MQTT_PORTS: '*:9099+', BAMBU_FTPS_PORTS: '*:9399+', BAMBU_ACCESS_CODES: '*:10000000+' };
    expect(printerMqttPort('acme-0-L-0-0', env)).toBe(9100);
    expect(printerLogin('acme-0-R-1-16', env)).toEqual({ port: 9499, code: '10000100' });
    expect(printerLogin('p1s-07', { BAMBU_ACCESS_CODES: '*:100+' }).code).toBe('107');
    expect(() => printerLogin('gantry', env)).toThrow('BAMBU_ACCESS_CODES names no access code for printer gantry');
  });

  it('checks the printer\'s certificate against Bambu\'s CA, by chain alone, when the site has it', () => {
    expect(printerBroker('p1s-02', { ...env, BAMBU_CA_FILE: '/certs/bambu-ca.pem' })).toMatchObject({ verifyServer: 'chain', caFile: '/certs/bambu-ca.pem' });
  });

  it('speaks TLS to the mock printers too, on the ports the site names', () => {
    expect(printerBroker('p1s-01', { ...env, BAMBU_MQTT_PORTS: '*:8801' })).toMatchObject({ url: 'mqtts://machines:8801', verifyServer: 'none' });
  });

  it('throws on a bad port, naming the setting', () => {
    expect(() => printerMqttPort('p1s-01', { BAMBU_MQTT_PORTS: '*:0' })).toThrow('BAMBU_MQTT_PORTS has no valid port for printer p1s-01: "0"');
  });
});

describe('printerFtps', () => {
  it('copies files unless BAMBU_FTPS is off, and refuses any other value', () => {
    expect([printerFtps({}), printerFtps({ BAMBU_FTPS: 'on' }), printerFtps({ BAMBU_FTPS: 'off' })]).toEqual([true, true, false]);
    expect(() => printerFtps({ BAMBU_FTPS: 'no' })).toThrow('BAMBU_FTPS must be on or off, got "no"');
  });
});
