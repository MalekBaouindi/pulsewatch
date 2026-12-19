import { describe, expect, it } from 'vitest';
import { isPublicAddress } from '../../src/net/ip.js';

describe('isPublicAddress', () => {
  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '93.184.216.34',
    '172.15.255.255',
    '172.32.0.1',
    '100.63.255.255',
    '100.128.0.1',
    '169.253.1.1',
    '2606:4700:4700::1111',
    '2001:4860:4860::8888',
    '::ffff:8.8.8.8',
    '64:ff9b::808:808',
    '2002:808:808::1',
  ])('accepts public address %s', (ip) => {
    expect(isPublicAddress(ip)).toBe(true);
  });

  it.each([
    ['unspecified', '0.0.0.0'],
    ['this network', '0.1.2.3'],
    ['loopback', '127.0.0.1'],
    ['loopback range', '127.255.255.254'],
    ['private 10/8', '10.0.0.1'],
    ['private 172.16/12 low', '172.16.0.1'],
    ['private 172.16/12 high', '172.31.255.255'],
    ['private 192.168/16', '192.168.1.1'],
    ['link-local', '169.254.1.1'],
    ['cloud metadata', '169.254.169.254'],
    ['CGNAT low', '100.64.0.1'],
    ['CGNAT high', '100.127.255.255'],
    ['IETF assignments', '192.0.0.8'],
    ['documentation 1', '192.0.2.1'],
    ['documentation 2', '198.51.100.7'],
    ['documentation 3', '203.0.113.9'],
    ['benchmarking', '198.19.255.255'],
    ['multicast', '224.0.0.1'],
    ['reserved', '240.0.0.1'],
    ['broadcast', '255.255.255.255'],
  ])('rejects IPv4 %s (%s)', (_name, ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });

  it.each([
    ['unspecified', '::'],
    ['loopback', '::1'],
    ['loopback expanded', '0:0:0:0:0:0:0:1'],
    ['unique local', 'fc00::1'],
    ['unique local fd', 'fd12:3456:789a::1'],
    ['link-local', 'fe80::1'],
    ['link-local with zone', 'fe80::1%eth0'],
    ['site-local', 'fec0::1'],
    ['multicast', 'ff02::1'],
    ['documentation', '2001:db8::1'],
    ['teredo', '2001:0:4136:e378:8000:63bf:3fff:fdd2'],
    ['mapped loopback', '::ffff:127.0.0.1'],
    ['mapped loopback hex', '::ffff:7f00:1'],
    ['mapped private', '::ffff:10.1.2.3'],
    ['mapped metadata', '::ffff:169.254.169.254'],
    ['mapped metadata hex', '::ffff:a9fe:a9fe'],
    ['IPv4-compatible loopback', '::127.0.0.1'],
    ['NAT64 to private', '64:ff9b::a00:1'],
    ['NAT64 local-use', '64:ff9b:1::1'],
    ['6to4 of loopback', '2002:7f00:1::1'],
    ['6to4 of private', '2002:c0a8:101::'],
    ['discard prefix', '100::1'],
  ])('rejects IPv6 %s (%s)', (_name, ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });

  it('accepts bracketed IPv6 literals', () => {
    expect(isPublicAddress('[2606:4700:4700::1111]')).toBe(true);
    expect(isPublicAddress('[::1]')).toBe(false);
  });

  it.each(['', 'not-an-ip', '256.1.1.1', '1.2.3', '1.2.3.4.5', 'example.com'])(
    'treats %j as not public',
    (value) => {
      expect(isPublicAddress(value)).toBe(false);
    },
  );
});
