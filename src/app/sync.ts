// What the shared music tools (the backing track, the metronome) need to play in time with one performer: how long
// a message from someone takes to arrive, and how long that person's sound takes to reach this side's ears.

import { signal } from '@preact/signals';
import { engine } from '../media/engine.ts';
import { settings } from './settings.ts';
import type { MemberInfo } from '../net/room.ts';
import type { PeerView } from './participants.ts';

/** Half the round trip (ms): the usual guess for the time one way. Of the shortest one lately: one slow answer on a busy
 * Wi-Fi is not a longer way, and must not move the clicks. null: not known yet. */
function wayOf(p: PeerView | undefined): number | null {
  const rtt = p?.stats?.rttLeast ?? p?.stats?.rtt;
  return typeof rtt === 'number' ? rtt / 2 : null;
}

/** How long a message from someone takes to arrive (ms; null: not known yet). */
export function wayFrom(peers: PeerView[], id: string): number | null {
  return wayOf(peers.find((p) => p.id === id));
}

/** How long ago they sent this message (ms): its way, as far as it is known, and what it waited for a network that was
 * gone (src/net/held-up.ts). */
export const sentAgo = (peers: PeerView[], id: string, msg: Record<string, unknown>): number =>
  (wayFrom(peers, id) ?? 0) + (Number(msg.heldUp) || 0);

/** This listener reduces the steady background noise in their sound. */
export const cleansNoise = (info: MemberInfo): boolean => settings.peek().cleanNoise.includes(keptUnder(info));

/** What somebody's sound takes besides the network (ms): their microphone's way out (as they said), this side's jitter
 * buffer, and their noise taken out of it here. One answer for all that must arrive with it: notes, track, clicks. */
export const besidesNetwork = (p: PeerView): number =>
  (p.remote?.sendMs ?? 20) + (p.stats?.bufferMs ?? 0) + (cleansNoise(p.info) ? engine.cleanMs : 0);

/**
 * How long the sound of `ref` takes to reach this side's ears (ms): their microphone's way out (as they said),
 * the network, this side's jitter buffer and its speakers. Their own speakers do not count: each side schedules
 * what it plays for the moment it is heard. 0 for this side itself, or when `ref` has left; null while it cannot be
 * known (their connection is being repaired, or has only just opened).
 */
export function soundDelayFrom(peers: PeerView[], selfId: string, ref: string): number | null {
  if (ref === selfId) return 0;
  const p = peers.find((x) => x.id === ref);
  if (!p) return 0;
  const way = wayOf(p);
  if (p.link !== 'connected' || !p.stats || way === null) return null;
  // their own measured extra (their speakers and microphone, Bluetooth headphones): they hear the track and play
  // along that much later
  const ms = besidesNetwork(p) + (p.remote?.hearExtra ?? 0) + way + engine.outputLatencyMs;
  return Math.max(1, ms);
}

/** (the sound card, where the browser does not say how long it takes) */
const LEAST_OUT_MS = 10;

/** How long after they played it their sound is heard here (ms), as shown beside them (null: not known yet). `out`: from
 * this page to the ears (Bluetooth headphones: 100 to 200 ms). */
export function heardAfter(p: PeerView, out: number): number | null {
  const rtt = p.stats?.rtt;
  return typeof rtt === 'number' ? Math.round(besidesNetwork(p) + rtt / 2 + Math.max(LEAST_OUT_MS, out)) : null;
}

/** Somebody the music can be in time with (someone whose connection is being repaired has not left). */
export const playsAlong = (p: PeerView): boolean =>
  (p.link === 'connected' || p.link === 'reconnecting') && p.info.role === 'player' && !p.info.of;

/** Who a tool will be in time with once this side starts it: whoever starts it is about to play, unless they chose
 * somebody else by hand (a teacher who starts the track their student sings to), for as long as that one is here. */
export const startsWith = (chosen: string, peers: PeerView[], selfId: string): string =>
  peers.some((p) => p.id === chosen && playsAlong(p)) ? chosen : selfId;

/** a change smaller than this is the network's wobble (ms) */
const STEADY_MS = 12;

/**
 * How much later than the one it is in time with a tool plays here, kept steady: it follows the network only when that
 * moved by more than a few ms, and stays as it is while it cannot be known (a short dropout must not make the clicks
 * and the track jump, and jump back). What this listener set by ear for that person comes on top, exactly.
 */
export class SoundDelay {
  readonly ms = signal(0);
  private ref = '';
  private measured = 0;

  follow(peers: PeerView[], selfId: string, ref: string): number {
    const now = soundDelayFrom(peers, selfId, ref);
    if (now !== null && (now === 0 || ref !== this.ref || Math.abs(now - this.measured) > STEADY_MS)) {
      this.ref = ref;
      this.measured = now;
    }
    const byEar = nudgeFor(peers.find((p) => p.id === ref)?.info);
    this.ms.value = this.measured && Math.max(1, Math.round(this.measured + byEar));
    return this.ms.peek();
  }
}

/** the largest change set by ear (ms, either way) */
export const MAX_NUDGE_MS = 200;
export const NUDGE_STEP_MS = 10;

/** What this listener set for someone is kept under their name, for the next lesson. Whoever typed none is kept apart by
 * the tab they are in: the next one without a name is somebody else. */
export const keptUnder = (info: Pick<MemberInfo, 'id' | 'name' | 'unnamed'>): string =>
  info.unnamed ? info.id : info.name;

/** What this listener set by ear for them (ms). */
export function nudgeFor(info: MemberInfo | undefined): number {
  const v = info ? settings.peek().nudge?.[keptUnder(info)] : 0;
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(-MAX_NUDGE_MS, Math.min(MAX_NUDGE_MS, v)) : 0;
}
