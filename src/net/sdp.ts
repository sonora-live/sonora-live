// Opus tuning for instruments. A session description tells the other side how this side wants to RECEIVE, so
// these settings are written into the descriptions we send:
//
//   stereo=1; sprop-stereo=1   stereo both ways (a piano is wide; mono microphones simply stay mono)
//   maxaveragebitrate=510000   no codec ceiling: the sender's quality setting decides (RTCRtpSender maxBitrate)
//   maxplaybackrate=48000      full band, 20 kHz
//   usedtx=0                   never stop sending during quiet passages: a soft, sustained note must not be
//                              treated as silence and cut
//   useinbandfec=1             forward error correction: a lost packet is rebuilt from the next one
//   cbr=0                      variable bitrate: more bits where the music needs them
//   a=ptime:10 / minptime=10   10 ms frames instead of 20: one frame less of delay at each end, the
//                              packetisation that low-latency game voice chat uses
//
// One of them goes into our own copy of the description as well (`hearOpus`): Chromium and Safari set up their decoder
// from that, and without stereo=1 in it they play in mono whatever arrives (measured: a sound on the left only came out
// on both sides; Firefox writes it by itself). Whoever wants to hear mono says so there, and goes on asking for stereo: a
// sender that is asked for mono takes Opus's telephone mode (libwebrtc), which cuts the bass (measured: 7 dB at a double
// bass's low E, 14 dB at a piano's lowest A). Only Firefox has to ask: it plays both sides of whatever is sent in stereo.

export interface OpusTuning {
  /** stereo, or mono */
  stereo: boolean;
  /** frame length in ms (10 or 20) */
  ptime: number;
}

export const DEFAULT_TUNING: OpusTuning = { stereo: true, ptime: 10 };

/** The description as the other side gets it. */
export const tuneOpus = (sdp: string, tuning: OpusTuning = DEFAULT_TUNING): string =>
  changeOpus(sdp, (p) => tuneParams(p, tuning), tuning.ptime);

/** The description as our own browser gets it: what arrives is decoded in stereo, or in mono. */
export const hearOpus = (sdp: string, stereo: boolean): string =>
  changeOpus(sdp, (p) => p.set('stereo', stereo ? '1' : '0'), null);

/** `change` what every Opus line of the audio sections says, and the frame length unless it is null. */
function changeOpus(
  sdp: string,
  change: (p: Map<string, string>) => Map<string, string>,
  ptime: number | null,
): string {
  const nl = sdp.includes('\r\n') ? '\r\n' : '\n';
  const lines = sdp.split(nl);
  // find the payload types of opus
  const opusPts = new Set<string>();
  for (const l of lines) {
    const m = /^a=rtpmap:(\d+) opus\/48000/i.exec(l);
    if (m) opusPts.add(m[1]);
  }
  if (!opusPts.size) return sdp;

  const out: string[] = [];
  let inAudio = false;
  let audioHasOpus = false;
  let ptimeWritten = ptime === null;
  const fmtpSeen = new Set<string>();

  const flushAudio = () => {
    if (inAudio && audioHasOpus) {
      // fmtp lines missing for an opus payload type
      for (const pt of opusPts) {
        if (!fmtpSeen.has(pt)) out.push(`a=fmtp:${pt} ${formatParams(change(new Map()))}`);
      }
      if (!ptimeWritten) out.push(`a=ptime:${ptime}`);
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('m=')) {
      flushAudio();
      inAudio = l.startsWith('m=audio');
      audioHasOpus =
        inAudio &&
        l
          .split(' ')
          .slice(3)
          .some((pt) => opusPts.has(pt.trim()));
      ptimeWritten = ptime === null;
      fmtpSeen.clear();
      out.push(l);
      continue;
    }
    if (inAudio && audioHasOpus) {
      const f = /^a=fmtp:(\d+) (.*)$/.exec(l);
      if (f && opusPts.has(f[1])) {
        fmtpSeen.add(f[1]);
        out.push(`a=fmtp:${f[1]} ${formatParams(change(parseParams(f[2])))}`);
        continue;
      }
      if (ptime !== null && l.startsWith('a=ptime:')) {
        out.push(`a=ptime:${ptime}`);
        ptimeWritten = true;
        continue;
      }
      if (l === '' && i === lines.length - 1) {
        flushAudio();
        inAudio = false;
        out.push(l);
        continue;
      }
    }
    out.push(l);
  }
  flushAudio();
  return out.join(nl);
}

function parseParams(s: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const part of s.split(';')) {
    const [k, v] = part.split('=');
    if (k?.trim()) m.set(k.trim(), (v ?? '').trim());
  }
  return m;
}

function tuneParams(p: Map<string, string>, t: OpusTuning): Map<string, string> {
  p.set('minptime', String(Math.min(10, t.ptime)));
  p.set('useinbandfec', '1');
  p.set('usedtx', '0');
  p.set('stereo', t.stereo ? '1' : '0');
  p.set('sprop-stereo', '1'); // (what we send)
  p.set('maxaveragebitrate', '510000');
  p.set('maxplaybackrate', '48000');
  p.set('cbr', '0');
  return p;
}

function formatParams(p: Map<string, string>): string {
  return [...p].map(([k, v]) => `${k}=${v}`).join(';');
}

/** Opus parameters this description asks for (tests and the connection panel). */
export function readOpus(sdp: string): { fmtp: Record<string, string>; ptime: number | null } | null {
  const pt = /a=rtpmap:(\d+) opus\/48000/i.exec(sdp)?.[1];
  if (!pt) return null;
  const fmtp = new RegExp(`a=fmtp:${pt} (.*)`).exec(sdp)?.[1] ?? '';
  const ptime = /a=ptime:(\d+)/.exec(sdp)?.[1];
  return { fmtp: Object.fromEntries(parseParams(fmtp.trim())), ptime: ptime ? Number(ptime) : null };
}

/** `a=setup:` of a session description: who starts the encryption ('active'), or that both can ('actpass'). */
export function roleOf(sdp: string | undefined): string | undefined {
  return /^a=setup:(\S+)/m.exec(sdp ?? '')?.[1];
}

/**
 * An offer on a connection that is encrypted already, with the part of the one who makes it instead of "either". Firefox
 * answers "either" in a new search for paths with "I start", also where it has been the one who waits: Chrome refuses such
 * an answer ("Failed to set SSL role"), and the search never came to an end. `starts`: whoever makes it is the one who
 * starts (null: not known yet).
 */
export function keepRole(offer: string, starts: boolean | null): string {
  return starts === null ? offer : offer.replace(/^a=setup:actpass/gm, `a=setup:${starts ? 'active' : 'passive'}`);
}
