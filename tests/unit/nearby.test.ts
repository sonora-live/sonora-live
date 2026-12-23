// Two devices in one home, or two homes (src/net/nearby.ts)? From the addresses in what they exchange to connect, as
// Chrome and Firefox write them.

import { describe, expect, it } from 'vitest';
import { networkOf, sameNetwork, viaOf } from '../../src/net/nearby.ts';

const sdp = (...candidates: string[]) =>
  [
    'v=0',
    'm=audio 9 UDP/TLS/RTP/SAVPF 111',
    ...candidates.map((c, i) => `a=candidate:${i} 1 udp 21130 ${c}`),
    'a=mid:0',
  ].join('\r\n');
const hidden = '4f0c6d9e-5a1b-4c3d-8e2f-1a2b3c4d5e6f.local 50001 typ host generation 0 network-cost 999';
const home = '192.168.1.20 50001 typ host generation 0';
const router = (ip: string) => `${ip} 50001 typ srflx raddr 0.0.0.0 rport 0 generation 0`;

describe('on the same network', () => {
  it('the teacher’s laptop and their tablet, behind one router', () => {
    expect(sameNetwork(sdp(hidden, router('198.51.100.7')), sdp(hidden, router('198.51.100.7')))).toBe(true);
    expect(sameNetwork(sdp(home, router('198.51.100.7')), sdp(hidden, router('198.51.100.7')))).toBe(true);
    // (each has an address of its own there, and they begin alike)
    const [laptop, tablet] = ['2a01:e0a:12:3450:1c2d:3e4f:5a6b:7c8d', '2a01:e0a:12:3450::17'];
    expect(sameNetwork(sdp(`${laptop} 50001 typ host`), sdp(router(tablet)))).toBe(true);
  });

  it('not two homes, whose routers give out the same addresses within', () => {
    expect(sameNetwork(sdp(home, router('198.51.100.7')), sdp(home, router('203.0.113.9')))).toBe(false);
    const [here, there] = ['2a01:e0a:12:3450::17', '2a01:e0a:12:9870::17'];
    expect(sameNetwork(sdp(`${here} 50001 typ host`), sdp(`${there} 50001 typ host`))).toBe(false);
  });

  it('not two people whose sound goes through the same relay, nor before any address is known', () => {
    const relay = '192.0.2.44 50001 typ relay raddr 198.51.100.7 rport 50001';
    expect(sameNetwork(sdp(hidden, relay), sdp(hidden, relay))).toBe(undefined);
    expect(sameNetwork(sdp(hidden), sdp(hidden, router('198.51.100.7')))).toBe(undefined);
    expect(sameNetwork('', '')).toBe(undefined);
  });

  it('the connection panel says so, and not of two homes that reach each other without a router’s help', () => {
    const host = (address?: string) => ({ candidateType: 'host', address });
    const [here, there] = [host('2a01:e0a:12:3450::17'), host('2a01:e0a:12:9870::17')];
    expect(viaOf(here, there, false)).toBe('internet');
    expect(viaOf(here, host('2a01:e0a:12:3450::20'), true)).toBe('local');
    expect(viaOf(host('192.168.1.20'), host('192.168.1.21'), false)).toBe('local');
    expect(viaOf(host(), host(), false)).toBe('local');
    expect(viaOf(host(), { candidateType: 'srflx', address: '198.51.100.7' }, false)).toBe('internet');
    expect(viaOf({ candidateType: 'relay' }, there, false)).toBe('relay');
  });

  it('nor does it say “across the internet” where the browser keeps their address to itself (Firefox)', () => {
    const [here, there] = [{ candidateType: 'host' }, { candidateType: 'prflx', address: '(redacted)' }];
    expect([true, false, undefined].map((same) => viaOf(here, there, same))).toEqual(['local', 'internet', null]);
    expect(viaOf(here, { candidateType: 'prflx', address: '198.51.100.7' }, undefined)).toBe('internet');
    expect(viaOf({ candidateType: 'srflx' }, there, undefined)).toBe('internet');
  });

  it('an address says which network it belongs to, unless it is one within a home', () => {
    for (const a of ['192.168.0.3', '10.0.0.3', '172.20.1.1', '100.90.1.1', '169.254.1.1', '127.0.0.1', '0.0.0.0'])
      expect(networkOf(a), a).toBe('');
    for (const a of ['fe80::1', 'fd12:3456::1', '::1', 'x.local', 'undefined', '']) expect(networkOf(a), a).toBe('');
    expect(networkOf('172.32.1.1')).toBe('172.32.1.1');
    expect(networkOf('2001:DB8::1')).toBe('2001:db8:0:0');
    expect(networkOf('2001:db8:0:0:9::1')).toBe('2001:db8:0:0');
    expect(networkOf('2001::4:5:6:7:8')).toBe('2001:0:0:4');
  });
});
