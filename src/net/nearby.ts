// Are two devices on the same network, in one home? What each side knows of the other's addresses says it (the
// descriptions the two exchange to connect): behind one router all have the same public IPv4 address, and IPv6 ones that
// begin alike. The addresses in the home itself say nothing: every router gives out 192.168.1.x, and the browser hides
// them where it can (a random name, ….local). Then only the path the two meet on says something (viaOf).

/** The network behind an address: '' when it does not say (one of a home itself, or hidden). */
export function networkOf(address: string): string {
  if (/^\d+(\.\d+){3}$/.test(address))
    return /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(address)
      ? ''
      : address;
  if (!/^[23][\da-f]{3}:[\da-f:]+$/i.test(address)) return '';
  // (the first half of it is the network's, the rest the device's; `::` stands for as many zeros as are missing)
  const [head, tail] = address.split('::').map((x) => x.split(':').filter(Boolean));
  const zeros = tail ? Array<string>(Math.max(0, 8 - head.length - tail.length)).fill('0') : [];
  return [...head, ...zeros, ...(tail ?? [])]
    .slice(0, 4)
    .map((x) => parseInt(x, 16).toString(16))
    .join(':');
}

/** The networks a description names (not a relay's: anyone's sound may come from there). */
const networks = (sdp: string): Set<string> => {
  const found = sdp.matchAll(/^a=candidate:\S+ \d+ \S+ \d+ (\S+) \d+ typ (?!relay)/gm);
  return new Set([...found].map(([, address]) => networkOf(address)).filter(Boolean));
};

/**
 * How the two meet, by the ends of the path in use (as the browser's statistics have them). Straight from one device's
 * own address to the other's is not always at home: with IPv6, no router in between changes it.
 *
 * `same`: what the descriptions say. null: it cannot be told. (They came to us from an address they had not named, and
 * Firefox keeps that one to itself. Of two devices in a home, that is how one of them often sees the other.)
 */
export function viaOf(
  ours: Record<string, unknown> | undefined,
  theirs: Record<string, unknown> | undefined,
  same: boolean | undefined,
): 'local' | 'internet' | 'relay' | null {
  const [a, b] = [ours?.candidateType, theirs?.candidateType];
  if (a === 'relay' || b === 'relay') return 'relay';
  const address = String(theirs?.address ?? '');
  if (a === 'host' && b === 'prflx' && !/[.:]/.test(address))
    return same ? 'local' : same === undefined ? null : 'internet';
  return a === 'host' && b === 'host' && (same || !networkOf(address)) ? 'local' : 'internet';
}

/** Both descriptions of a connection: the two are on one network. undefined: one of them does not name any (yet). */
export function sameNetwork(ours: string, theirs: string): boolean | undefined {
  const [here, there] = [networks(ours), networks(theirs)];
  if (!here.size || !there.size) return undefined;
  return [...there].some((n) => here.has(n));
}
