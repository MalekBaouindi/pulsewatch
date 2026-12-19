import net from 'node:net';

type V4 = [number, number, number, number];

// [network, prefix length]. Everything here is unreachable or sensitive from a public monitor.
const BLOCKED_V4: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local, includes the 169.254.169.254 cloud metadata service
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // deprecated 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, includes the broadcast address
];

function parseV4(address: string): V4 | null {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
  if (nums.some((n) => Number.isNaN(n) || n > 255)) return null;
  return nums as V4;
}

const toInt = (v4: V4): number => ((v4[0] << 24) | (v4[1] << 16) | (v4[2] << 8) | v4[3]) >>> 0;

const BLOCKED_V4_INT = BLOCKED_V4.map(([base, prefix]) => {
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return { network: (toInt(parseV4(base) as V4) & mask) >>> 0, mask };
});

function isPublicV4(v4: V4): boolean {
  const value = toInt(v4);
  return !BLOCKED_V4_INT.some(({ network, mask }) => ((value & mask) >>> 0) === network);
}

/** Expands an IPv6 literal (compressed, with embedded IPv4 or zone id) into eight 16-bit groups. */
function parseV6(address: string): number[] | null {
  let s = address;
  const zone = s.indexOf('%');
  if (zone >= 0) s = s.slice(0, zone);

  const lastColon = s.lastIndexOf(':');
  const tail = s.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseV4(tail);
    if (!v4) return null;
    s =
      s.slice(0, lastColon + 1) +
      (((v4[0] << 8) | v4[1]).toString(16) + ':' + ((v4[2] << 8) | v4[3]).toString(16));
  }

  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = 8 - head.length - rest.length;
  if (halves.length === 1 ? fill !== 0 : fill < 0) return null;

  const groups = [...head, ...Array<string>(fill).fill('0'), ...rest].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => g >= 0 && g <= 0xffff) ? groups : null;
}

const v4From = (hi: number, lo: number): V4 => [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff];

function isPublicV6(g: number[]): boolean {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g as [number, number, number, number, number, number, number, number];
  const topFiveZero = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0;

  // IPv4-mapped (::ffff:a.b.c.d): judged by the embedded IPv4 address.
  if (topFiveZero && g5 === 0xffff) return isPublicV4(v4From(g6, g7));
  // ::/96 covers unspecified, loopback and the deprecated IPv4-compatible form.
  if (topFiveZero && g5 === 0) return false;
  // NAT64 64:ff9b::/96 translates to the embedded IPv4 address; 64:ff9b:1::/48 is local-use.
  if (g0 === 0x64 && g1 === 0xff9b) {
    if (g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) return isPublicV4(v4From(g6, g7));
    return false;
  }
  // 6to4 2002::/16 embeds an IPv4 address.
  if (g0 === 0x2002) return isPublicV4(v4From(g1, g2));
  if (g0 === 0x2001) {
    if (g1 === 0) return false; // Teredo
    if (g1 === 0xdb8) return false; // documentation
    if (g1 === 2 && g2 === 0) return false; // benchmarking
    if ((g1 & 0xfff0) === 0x10 || (g1 & 0xfff0) === 0x20) return false; // ORCHID
  }
  if (g0 === 0x3fff && (g1 & 0xf000) === 0) return false; // documentation
  // Allowlist: only global unicast 2000::/3. This drops ULA, link-local, site-local, multicast.
  return (g0 & 0xe000) === 0x2000;
}

/** True only for addresses that are routable on the public internet. Unparseable input is not public. */
export function isPublicAddress(address: string): boolean {
  const bare = address.replace(/^\[|\]$/g, '');
  const family = net.isIP(bare);
  if (family === 4) {
    const v4 = parseV4(bare);
    return v4 !== null && isPublicV4(v4);
  }
  if (family === 6) {
    const v6 = parseV6(bare);
    return v6 !== null && isPublicV6(v6);
  }
  return false;
}
