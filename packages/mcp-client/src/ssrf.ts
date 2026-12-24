// SSRF host classification — M3-08 / D17.
import type { SsrfPolicy } from "./types";

function parseIpv4(h: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((p) => p <= 255) ? parts : null;
}

function isPrivateIpv4(p: number[]): boolean {
  const [a, b] = p as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

/** Expand an IPv6 literal into 8 16-bit groups, or null if malformed. */
function parseIpv6(h: string): number[] | null {
  let s = h;
  const zone = s.indexOf("%");
  if (zone >= 0) s = s.slice(0, zone);
  const v4 = /(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(s);
  if (v4) {
    const p = parseIpv4(v4[1]!);
    if (!p) return null;
    s = s.slice(0, s.length - v4[1]!.length) +
      ((p[0]! << 8) | p[1]!).toString(16) + ":" + ((p[2]! << 8) | p[3]!).toString(16);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  let groups: string[];
  if (halves.length === 2) {
    const missing = 8 - head.length - tail.length;
    if (missing < 1) return null;
    groups = [...head, ...Array(missing).fill("0"), ...tail];
  } else {
    groups = head;
  }
  if (groups.length !== 8) return null;
  const out = groups.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return out.some(Number.isNaN) ? null : out;
}

export function isPrivateHost(host: string): boolean {
  let h = host.trim().toLowerCase();
  if (h.startsWith("[") && h.endsWith("]")) h = h.slice(1, -1);
  if (h.endsWith(".")) h = h.slice(0, -1);
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  const v4 = parseIpv4(h);
  if (v4) return isPrivateIpv4(v4);
  // Integer / hex IPv4 shorthands (e.g. 2130706433, 0x7f000001) resolve to IPv4: refuse.
  if (/^(0x[0-9a-f]+|\d+)$/.test(h)) return true;
  if (h.includes(":")) {
    const g = parseIpv6(h);
    if (!g) return true; // unparseable literal: fail closed
    const g0 = g[0]!;
    if (g.every((x) => x === 0)) return true; // ::
    if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
    if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10
    if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7
    if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
      // IPv4-mapped
      return isPrivateIpv4([g[6]! >> 8, g[6]! & 255, g[7]! >> 8, g[7]! & 255]);
    }
    return false;
  }
  return false;
}

export function isHostAllowed(host: string, policy: SsrfPolicy): boolean {
  if (!host) return true;
  if (policy.allowedHosts.length > 0 && !policy.allowedHosts.includes(host)) return false;
  if (policy.blockPrivateRanges && isPrivateHost(host)) return false;
  return true;
}
