import { afterEach, describe, expect, it, vi } from 'vitest';
import { LatencyGuard, MIN_VIDEO_BPS, QUEUE_MS } from '../../src/net/guard.ts';
import { PeerLink, RELAY_VIDEO_BPS } from '../../src/net/peer.ts';

const WANT = 2_000_000;

describe('latency guard', () => {
  it('leaves the video alone while the round trip stays near its usual value', () => {
    const g = new LatencyGuard();
    for (let t = 0; t < 60_000; t += 1000) g.sample(20 + (t % 3000 === 0 ? 15 : 0), t, WANT);
    expect(g.cap).toBe(Infinity);
  });

  it('cuts the video at once when a queue builds, down to a floor', () => {
    const g = new LatencyGuard();
    for (let t = 0; t < 10_000; t += 1000) g.sample(20, t, WANT);
    expect(g.sample(20 + QUEUE_MS + 100, 10_000, WANT)).toBe(true);
    expect(g.cap).toBe(WANT / 2);
    for (let t = 11_000; t < 15_000; t += 1000) g.sample(900, t, WANT);
    expect(g.cap).toBe(MIN_VIDEO_BPS);
    // (and where that is too much as well, the sound gives way too, and it is still a picture that moves)
    for (let t = 15_000; t < 40_000; t += 1000) g.sample(900, t, WANT);
    expect(g.cap).toBe(75_000);
  });

  it('gives the video its room back gently once the queue is gone', () => {
    const g = new LatencyGuard();
    for (let t = 0; t < 5000; t += 1000) g.sample(20, t, WANT);
    for (let t = 5000; t < 9000; t += 1000) g.sample(500, t, WANT);
    const low = g.cap;
    let t = 9000;
    const steps: number[] = [];
    while (g.cap !== Infinity && t < 200_000) {
      g.sample(22, t, WANT);
      steps.push(g.cap);
      t += 1000;
    }
    expect(g.cap).toBe(Infinity);
    // several seconds of calm between raises, never a jump back in one go
    expect(t - 9000).toBeGreaterThan(20_000);
    expect(steps.find((c) => c > low)).toBeCloseTo(low * 1.25);
  });

  it('a slow but steady path (a relay) is its own baseline, not a queue', () => {
    const g = new LatencyGuard();
    for (let t = 0; t < 60_000; t += 1000) g.sample(180 + ((t / 1000) % 5) * 6, t, WANT);
    expect(g.cap).toBe(Infinity);
  });
});

describe('the music on a line that has become too narrow for it', () => {
  const HIGH = 192_000;
  type Line = (sound: number, t: number) => number;
  /** a queue is never as long twice in a row */
  const waver = (rtt: number, t: number) => (rtt < 300 ? rtt : rtt + ((t >> 1) % 2) * 30);
  /** how much of the sound does not arrive, ours there and theirs here */
  type Lost = { ours?: number; theirs?: number };
  /** `line(sound)`: the round trip on it while so much is sent, measured every 2 s; the picture is whatever there is */
  function played(g: LatencyGuard, from: number, seconds: number, line: Line, bps?: number, lost: Lost = {}) {
    const sent: number[] = [];
    for (let t = from; t < from + seconds; t++) {
      g.look(t * 1000, WANT, { bps, ...lost });
      if (t % 2 === 0) g.sample(waver(line(g.soundOf(HIGH), t), t), t * 1000, WANT);
      sent.push(g.soundOf(HIGH));
    }
    return sent;
  }
  const good = () => 30;
  /** has room for sound at 96 kbit/s, not for more */
  const narrow = (sound: number) => (sound > 96_000 ? 500 : 40);

  it('is as asked while the line has room, and while the picture still has something to give', () => {
    const g = new LatencyGuard();
    expect(new Set(played(g, 0, 600, good, 2_000_000))).toEqual(new Set([HIGH]));
    g.sample(400, 600_000, WANT);
    expect(g.cap).toBeLessThan(WANT);
    expect(g.soundOf(HIGH)).toBe(HIGH);
  });

  it('is sent smaller after a few seconds, and stays so while the browser takes the line for a narrow one', () => {
    const g = new LatencyGuard();
    played(g, 0, 20, good, 900_000);
    const sent = played(g, 20, 300, narrow, 230_000);
    expect(sent.indexOf(96_000)).toBeLessThanOrEqual(2);
    expect(new Set(sent.slice(3))).toEqual(new Set([96_000]));
    // and whole again some seconds after the line is
    const after = played(g, 320, 30, good, 900_000);
    expect(after.indexOf(HIGH)).toBeLessThanOrEqual(12);
    expect(after.at(-1)).toBe(HIGH);
  });

  it('is as asked again at once when the Wi-Fi only stuttered', () => {
    const g = new LatencyGuard();
    played(g, 0, 20, good, 5_000_000);
    // (what Chrome says after a hiccup of a tenth of a second, while the camera is covered)
    const line = [230, 260, 320, 350, 390, 410, 545, 545, 5000, 5000].map((kbps) => kbps * 1000);
    const sent = line.flatMap((bps, i) => played(g, 20 + i, 1, good, bps));
    expect(sent.lastIndexOf(96_000)).toBeLessThanOrEqual(5);
    expect(sent.at(-1)).toBe(HIGH);
    // and the next one is met in the same way, also when its round trip was measured
    expect(played(g, 30, 3, (_, t) => (t === 30 ? 200 : 30), 230_000).at(-1)).toBe(96_000);
    expect(played(g, 33, 2, good, 5_000_000).at(-1)).toBe(HIGH);
  });

  it('is as asked again too where the browser goes on thinking little of the line, but nothing waits on it', () => {
    const g = new LatencyGuard();
    played(g, 0, 20, good, 5_000_000);
    expect(played(g, 20, 3, good, 230_000).at(-1)).toBe(96_000);
    const sent = played(g, 23, 60, good, 335_000);
    expect(sent.lastIndexOf(96_000)).toBeLessThan(15);
  });

  it('without a picture, or in a browser that says nothing of the line: tried larger less and less often', () => {
    const g = new LatencyGuard();
    played(g, 0, 20, good);
    const sent = played(g, 20, 900, narrow);
    expect(sent.indexOf(96_000)).toBeLessThan(12);
    const first = sent.slice(12, 120).filter((x) => x === HIGH).length;
    const last = sent.slice(-300).filter((x) => x === HIGH).length;
    expect(first).toBeGreaterThan(0);
    expect(last).toBeLessThanOrEqual(3);
    expect(sent).not.toContain(64_000);
  });

  it('is sent smaller still where even that is too much, and never below', () => {
    const g = new LatencyGuard();
    played(g, 0, 20, good);
    const sent = played(g, 20, 120, (sound) => (sound > 64_000 ? 500 : 40), 230_000);
    expect(sent.indexOf(64_000)).toBeLessThan(20);
    expect(sent.at(-1)).toBe(64_000);
    // (less was asked for than that)
    expect(g.soundOf(48_000)).toBe(48_000);
  });

  it('the picture beside it, which has as little as possible, does not crowd it out every few seconds to get more', () => {
    const g = new LatencyGuard();
    played(g, 0, 20, good);
    // (room for the sound at its least and a picture of 100 kbit/s)
    let queued = 0;
    const line = (sound: number) => {
      const full = sound + Math.min(g.cap, WANT) > 164_000;
      queued += Number(full);
      return full ? 500 : 40;
    };
    played(g, 20, 60, line);
    queued = 0;
    played(g, 80, 600, line);
    expect(queued).toBeLessThan(15);
    // and where there is room again it is soon as asked
    played(g, 680, 330, good);
    expect([g.cap, g.soundOf(HIGH)]).toEqual([Infinity, HIGH]);
  });

  it('nor does it get more when the sound was tried whole again, and that was too much', () => {
    const g = new LatencyGuard();
    played(g, 0, 20, good);
    for (let t = 20; t < 900; t++) {
      const before = Math.min(g.cap, WANT);
      const queue = g.soundOf(HIGH) + before > 230_000;
      if (t % 2 === 0) g.sample(queue ? 500 : 40, t * 1000, WANT);
      if (queue) expect(g.cap).toBeLessThanOrEqual(before);
    }
  });

  /** what is sent, and a line that has room for so much of it (with what is around each packet, as in browsers) */
  const full = (g: LatencyGuard, room: number) =>
    g.soundOf(HIGH) + 50_000 + (g.soundOnly ? 0 : Math.min(g.cap, WANT) + 25_000) > room;

  it('where even the least of both is too much, the picture pauses: no queue any more, and it is back when there is room', () => {
    const g = new LatencyGuard();
    played(g, 0, 20, good);
    let queued = 0;
    const line = () => {
      queued += Number(full(g, 150_000));
      return full(g, 150_000) ? 500 : 40;
    };
    played(g, 20, 30, line);
    expect(g.soundOnly).toBe(true);
    expect(g.soundOf(HIGH)).toBe(64_000);
    // tried again, less and less often
    queued = 0;
    let without = 0;
    for (let t = 50; t < 1260; t++) {
      played(g, t, 1, line);
      without += Number(g.soundOnly);
    }
    expect(queued).toBeLessThan(15);
    expect(without).toBeGreaterThan(1100);
    // and where there is room again: after the wait of the last attempt
    played(g, 1260, 330, good);
    expect(g.soundOnly).toBe(false);
    played(g, 1590, 60, good);
    expect([g.cap, g.soundOf(HIGH)]).toEqual([Infinity, HIGH]);
  });

  it('a queue that has stood for minutes is still one: the sound does not grow into it', () => {
    const g = new LatencyGuard();
    played(g, 0, 20, good);
    // (hardly room for anything: most is lost, whatever is sent)
    for (let t = 20; t < 620; t++) {
      played(g, t, 1, () => 570, undefined, { ours: 0.5, theirs: 0.5 });
      if (t > 60) expect([g.soundOf(HIGH), g.soundOnly], `after ${t} s`).toEqual([64_000, true]);
    }
  });

  it('while much of the sound is missing, it does not take half a minute to get there, however few measurements come', () => {
    const until = (lost: Lost) => {
      const g = new LatencyGuard();
      played(g, 0, 20, good);
      for (let t = 20; ; t++) {
        g.look(t * 1000, 250_000, lost);
        if (t % 8 === 0) g.sample(500 + (t % 16) * 4, t * 1000, 250_000);
        if (g.soundOnly || t > 200) return t - 20;
      }
    };
    expect(until({ ours: 0.3 })).toBeLessThan(18);
    // (a page from before, which does not say what it misses: what is missing here tells as much)
    expect(until({ theirs: 0.3 })).toBeLessThan(18);
    expect(until({})).toBeGreaterThan(25);
  });

  it('a line with room for a small picture, in Firefox, which goes on sending what it had in hand: the picture stays', () => {
    const g = new LatencyGuard();
    played(g, 0, 20, good);
    // (measured on 300 kbit/s: much is lost until some seconds after the sound is at its smallest, and nothing from then on.
    // The last measurement is an old one all that time)
    let small = Infinity;
    for (let t = 20; t < 60; t++) {
      const missing = t < small + 4;
      g.look(t * 1000, 250_000, missing ? { ours: 0.35, theirs: 0.35 } : { ours: 0.01, theirs: 0.01 });
      if (missing ? t === 24 : t % 4 === 0) g.sample(missing ? 544 : 80, t * 1000, 250_000);
      if (g.soundOf(HIGH) === 64_000) small = Math.min(small, t);
      expect(g.soundOnly, `after ${t} s`).toBe(false);
    }
    expect(small).toBeLessThan(35);
  });

  it('the picture is back, and its first one, a large one, fills the line for a moment: it stays', () => {
    const paused = () => {
      const g = new LatencyGuard();
      played(g, 0, 20, good);
      played(g, 20, 30, () => 500, undefined, { ours: 0.2, theirs: 0.2 });
      expect(g.soundOnly).toBe(true);
      let t = 50;
      while (g.soundOnly) played(g, t++, 1, good);
      return [g, t] as const;
    };
    const [g, t] = paused();
    g.sample(320, (t + 1) * 1000, WANT);
    g.sample(45, (t + 3) * 1000, WANT);
    expect(g.soundOnly).toBe(false);
    // and where it is too much for the line, it is seen all the same
    const [h, u] = paused();
    h.sample(320, (u + 1) * 1000, WANT);
    h.sample(350, (u + 3) * 1000, WANT);
    expect(h.soundOnly).toBe(true);
    // at once, if it costs the sound
    const [i, v] = paused();
    i.look((v + 1) * 1000, WANT, { ours: 0.4, theirs: 0 });
    i.sample(320, (v + 1) * 1000, WANT);
    expect(i.soundOnly).toBe(true);
  });

  it('their picture still fills the way back when ours has paused: that is no reason to send ours again', () => {
    const g = new LatencyGuard();
    played(g, 0, 20, good);
    // (theirs pauses half a minute later: until then a third of what they play is lost here)
    played(g, 20, 40, () => 330, undefined, { theirs: 0.33 });
    expect(g.soundOnly).toBe(true);
    for (let t = 60; t < 90; t++) {
      played(g, t, 1, () => 330, undefined, { theirs: 0.33 });
      expect(g.soundOnly, `after ${t} s`).toBe(true);
    }
  });

  it('two seconds without the Wi-Fi: the picture is hardly smaller afterwards, and soon as it was', () => {
    const g = new LatencyGuard();
    played(g, 0, 20, good);
    played(g, 20, 2, () => 300, undefined, { ours: 0.8, theirs: 0.8 });
    const after = played(g, 22, 15, good);
    expect(new Set(after)).toEqual(new Set([HIGH]));
    expect(g.cap).toBe(Infinity);
  });

  it('only their way to us is poor: our picture and our sound stay as they are', () => {
    const upload = (t: number) => (t % 10 < 3 ? 0.3 : 0);
    // Chrome knows that its own line has room; in Firefox it is seen by what arrives there, and what does not here
    for (const seen of [
      (t: number) => ({ bps: 5_000_000, theirs: upload(t) }),
      (t: number) => ({ ours: 0.01, theirs: upload(t) }),
    ]) {
      const g = new LatencyGuard();
      played(g, 0, 20, good);
      for (let t = 20; t < 200; t++) {
        g.look(t * 1000, WANT, seen(t));
        if (t % 2 === 0) g.sample(upload(t) ? 330 : 80, t * 1000, WANT);
        expect([g.cap, g.soundOf(HIGH)], `${t} s`).toEqual([Infinity, HIGH]);
        // (it says what is missing here, and asks for the same)
        if (upload(t) && t % 2 === 0) expect(g.troubled).toBe(true);
      }
      // ours has become poor as well
      for (let t = 200; t < 230; t++) {
        g.look(t * 1000, WANT, { ours: 0.3, theirs: 0.3 });
        if (t % 2 === 0) g.sample(500, t * 1000, WANT);
      }
      expect(g.soundOnly).toBe(true);
    }
  });

  it('the browser gave the connection up on that line: the new one begins as small, and does not take the queue for usual', () => {
    const old = new LatencyGuard();
    played(old, 0, 20, good);
    played(old, 20, 30, () => 500);
    expect(old.soundOnly).toBe(true);
    const g = new LatencyGuard(old);
    expect([g.soundOnly, g.soundOf(HIGH)]).toEqual([true, 64_000]);
    g.anew(true);
    played(g, 60, 15, () => 500);
    expect([g.soundOnly, g.soundOf(HIGH)]).toEqual([true, 64_000]);
    // (there is room by now)
    played(g, 75, 200, good);
    expect([g.cap, g.soundOf(HIGH)]).toEqual([Infinity, HIGH]);
    // and after one that was as asked, everything is anew
    expect(new LatencyGuard(g).held).toBe(false);
  });

  it('a queue that is not ours: the picture is back after some seconds, both grow again, and it does not pause again', () => {
    const g = new LatencyGuard();
    played(g, 0, 20, good);
    let paused = 0;
    // (somebody else on this line loads something for minutes: a long wait, now more, now less)
    for (let t = 20; t < 320; t++) {
      played(g, t, 1, () => 230 + (t % 8) * 6, undefined, { ours: 0.01, theirs: 0.01 });
      paused += Number(g.soundOnly);
      if (t > 70) expect(g.soundOnly, `after ${t} s`).toBe(false);
    }
    expect(paused).toBeLessThan(25);
    expect([g.cap, g.soundOf(HIGH)]).toEqual([Infinity, HIGH]);
    // (what is usual now is that: a queue on it counts)
    g.sample(400, 320_000, WANT);
    expect(g.cap).toBeLessThan(WANT);
  });

  it('the way has become longer: long round trips, all alike, and nothing is lost. The picture does not pause for that', () => {
    const g = new LatencyGuard();
    played(g, 0, 20, good);
    const after: number[] = [];
    for (let t = 20; t < 80; t++) {
      after.push(...played(g, t, 1, () => 190 + (t % 6), undefined, { ours: 0, theirs: 0.01 }));
      expect(g.soundOnly).toBe(false);
    }
    expect(after.filter((bps) => bps < HIGH).length).toBeLessThan(20);
    expect([g.cap, after.at(-1)]).toEqual([Infinity, HIGH]);
  });

  it('theirs pauses long after ours: a queue taken for theirs until then is seen to be ours as soon as our sound suffers', () => {
    const g = new LatencyGuard();
    played(g, 0, 20, good);
    played(g, 20, 20, () => 500, undefined, { ours: 0.2, theirs: 0.2 });
    expect(g.soundOnly).toBe(true);
    // (their picture still fills the way back; hardly anything is lost of it)
    let t = 40;
    while (g.soundOnly && t < 80) played(g, t++, 1, () => 400, undefined, { ours: 0, theirs: 0.03 });
    expect(g.soundOnly).toBe(false);
    // ours is back, and now it is too much for the line: a twelfth of the sound is lost
    const from = t;
    while (!g.soundOnly && t < from + 60) played(g, t++, 1, () => 400, undefined, { ours: 0.08, theirs: 0 });
    expect(t - from).toBeLessThan(20);
  });

  it('a full line on which nothing is lost for some seconds: no longer way, and seen as soon as much is lost', () => {
    const g = new LatencyGuard();
    played(g, 0, 20, good);
    const steady = () => 290;
    played(g, 20, 20, steady, undefined, { ours: 0.2, theirs: 0.2 });
    expect(g.soundOnly).toBe(true);
    played(g, 40, 30, steady, undefined, { ours: 0.01, theirs: 0.01 });
    expect(g.soundOnly).toBe(false);
    played(g, 70, 12, steady, undefined, { ours: 0.2, theirs: 0.2 });
    expect(g.soundOnly).toBe(true);
  });

  it('on another network it is as asked again', () => {
    const g = new LatencyGuard();
    played(g, 0, 20, good);
    played(g, 20, 20, narrow);
    expect(g.soundOf(HIGH)).toBeLessThan(HIGH);
    expect(g.anew()).toBe(true);
    expect(g.soundOf(HIGH)).toBe(HIGH);
  });

  it('a connection that has just begun, which the browser takes for narrow at first, is left alone', () => {
    const g = new LatencyGuard();
    expect(new Set(played(g, 0, 5, good, 280_000))).toEqual(new Set([HIGH]));
  });
});

describe('from the Wi-Fi to the phone’s network, in the middle of a lesson', () => {
  // what the browser measures: the way in use, the round trip on it, and the one the sound last reported
  let [way, rtt, answers, reported] = ['wifi', 20, 0, 20];
  let asked: number[] = [];
  /** the picture is sent */
  let filmed = true;
  const said: { t: string; paused?: boolean }[] = [];
  /** seconds of their sound that came so far */
  let sound = 0;
  let coming = true;
  /** Safari before version 17 does not say which sound it is, and counts that of a screen nobody shares as well */
  let safari16 = false;
  /** what is asked for the sound, bit/s */
  let asSound = 0;
  /** what else the browser says, for the tests of a narrow line */
  const none = { lost: false, picture: 0, reports: 0, room: 0, file: 0, address: '' };
  let more = { ...none };
  /** (`way` is that network, and then perhaps which search on it found the way) */
  const network = () => way.split(',')[0];
  /** which connection the file goes over (0: any), of so many */
  let [fileFor, made] = [0, 0];
  class Connection {
    private readonly nth = ++made;
    signalingState = 'stable';
    connectionState = 'connected';
    localDescription = { type: 'offer', sdp: '' };
    remoteDescription = { type: 'answer', sdp: '' };
    addTransceiver(kind: string) {
      const encodings = [{ active: true } as { maxBitrate?: number; maxFramerate?: number; active: boolean }];
      return {
        mid: null,
        sender: {
          getParameters: () => ({ encodings }),
          setParameters: async (p: { encodings: typeof encodings }) => {
            const [e] = p.encodings;
            if (kind === 'video' && e.maxFramerate) {
              asked.push(e.maxBitrate!);
              filmed = e.active;
            }
            if (kind === 'audio' && (e as { priority?: string }).priority === 'high') asSound = e.maxBitrate!;
          },
        },
      };
    }
    createDataChannel = (label: string) => ({
      label,
      readyState: 'open',
      send: (text: string) => label === 'ctl' && said.push(JSON.parse(text)),
      close() {},
      onopen: null,
    });
    getTransceivers = () => [];
    close() {}
    async getStats() {
      if (!more.lost) answers++;
      if (more.reports) more.reports++;
      if (more.file) more.file += 100_000;
      if (coming) sound += 1;
      return new Map<string, object>([
        ['t', { id: 't', type: 'transport', selectedCandidatePairId: way }],
        // (our address on each network)
        [
          'c',
          { id: 'c', type: 'local-candidate', candidateType: way === 'relay' ? 'relay' : 'host', address: network() },
        ],
        [
          way,
          {
            id: way,
            type: 'candidate-pair',
            localCandidateId: 'c',
            remoteCandidateId: 'd',
            ...(more.room ? { availableOutgoingBitrate: more.room } : {}),
            currentRoundTripTime: rtt / 1000,
            responsesReceived: answers,
          },
        ],
        [
          'a',
          {
            id: 'a',
            type: 'inbound-rtp',
            kind: 'audio',
            jitterBufferDelay: sound * 48_000 * 0.07,
            jitterBufferEmittedCount: sound * 48_000,
            bytesReceived: sound * 24_000,
            packetsReceived: sound * 100,
          },
        ],
        ...(safari16 ? [['b', unused] as const] : []),
        ...(more.address ? [['d', { id: 'd', type: 'remote-candidate', address: more.address }] as const] : []),
        [
          'f',
          { id: 'f', type: 'data-channel', label: 'file', bytesSent: fileFor && fileFor !== this.nth ? 0 : more.file },
        ],
        ['v', { id: 'v', type: 'outbound-rtp', kind: 'video', bytesSent: sound * 30_000, packetsSent: sound * 30 }],
        [
          'w',
          {
            id: 'w',
            type: 'remote-inbound-rtp',
            kind: 'video',
            packetsReceived: 1,
            roundTripTime: more.picture / 1000,
            roundTripTimeMeasurements: more.reports,
          },
        ],
        // (the sound's own report is late: the first after the change is still about the way before)
        [
          's',
          {
            id: 's',
            type: 'remote-inbound-rtp',
            kind: 'audio',
            roundTripTime: reported / 1000,
            roundTripTimeMeasurements: answers,
          },
        ],
      ]);
    }
  }
  const unused = {
    id: 'b',
    type: 'inbound-rtp',
    kind: 'audio',
    jitterBufferDelay: 0,
    jitterBufferEmittedCount: 0,
    bytesReceived: 0,
    packetsReceived: 0,
  };
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    more = { ...none };
    fileFor = 0;
  });

  function connected() {
    vi.useFakeTimers();
    vi.stubGlobal('RTCPeerConnection', Connection);
    const params = { audioBitrate: 128_000, videoBitrate: WANT, extraBitrate: 1 };
    const link = new PeerLink({
      id: 'b',
      selfId: 'a',
      initiator: true,
      iceServers: [],
      tracks: { audio: null, video: null, extra: null, screenAudio: null },
      streams: {} as never,
      params,
      tuning: { stereo: true, ptime: 10 },
    });
    const wait = async (s: number) => {
      for (let i = 0; i < s; i += 2.5) {
        await vi.advanceTimersByTimeAsync(2500);
        await link.stats();
        reported = rtt;
      }
    };
    link.ctl.onopen!(new Event('open'));
    link.setParams(params);
    return { link, wait };
  }

  it('through a relay, where the picture is small: it is cut at the first sign of a queue, not at the fourth', async () => {
    [way, rtt] = ['relay', 80];
    const { link, wait } = connected();
    await wait(60);
    expect(asked.at(-1)).toBe(RELAY_VIDEO_BPS);
    rtt = 200;
    await wait(2.5);
    expect(asked.at(-1)).toBeLessThan(RELAY_VIDEO_BPS);
    // and it comes back to what a relay is to carry
    rtt = 80;
    await wait(60);
    expect(asked.at(-1)).toBe(RELAY_VIDEO_BPS);
    link.close();
  });

  it('a line of 300 kbit/s in Firefox, whose own measurements are lost there: the sound gives way all the same', async () => {
    [way, rtt] = ['wifi', 40];
    const { link, wait } = connected();
    await wait(10);
    expect(asSound).toBe(128_000);
    // (the picture's reports arrive, half a second late)
    more = { ...none, lost: true, picture: 580, reports: 1 };
    await wait(25);
    expect(asSound).toBeLessThan(128_000);
    expect(asked.at(-1)).toBe(75_000);
    link.close();
  });

  it('a line with room for the sound only: the picture is not sent, and they are told; and again when it is back', async () => {
    [way, rtt] = ['wifi', 40];
    const { link, wait } = connected();
    const pictures = () => said.filter((m) => m.t === 'picture').map((m) => m.paused);
    said.length = 0;
    await wait(10);
    expect(filmed).toBe(true);
    rtt = 400;
    await wait(20);
    expect([filmed, pictures()]).toEqual([false, [true]]);
    expect((await link.stats())!.oursPaused).toBe(true);
    // (another setting changed meanwhile says nothing about that)
    link.setParams({ audioBitrate: 192_000, videoBitrate: WANT, extraBitrate: 1 });
    rtt = 40;
    await wait(5);
    expect(filmed).toBe(false);
    await wait(40);
    expect([filmed, pictures(), asSound]).toEqual([true, [true, false], 192_000]);
    // and theirs
    const tell = (paused: unknown) =>
      link.ctl.onmessage!({ data: JSON.stringify({ t: 'picture', paused }) } as MessageEvent);
    tell(true);
    expect((await link.stats())!.theirsPaused).toBe(true);
    tell(false);
    expect((await link.stats())!.theirsPaused).toBe(false);
    link.close();
  });

  it('while there is trouble each side tells the other how much of the sound arrives, and nothing is said of it before', async () => {
    [way, rtt] = ['wifi', 40];
    const { link, wait } = connected();
    const heard = () => said.filter((m) => m.t === 'heard').length;
    const tell = (lost: unknown) => link.ctl.onmessage!({ data: JSON.stringify({ t: 'heard', lost }) } as MessageEvent);
    said.length = 0;
    await wait(20);
    expect(heard()).toBe(0);
    // (much of ours does not arrive there, and the measurements hardly come)
    [more, rtt] = [{ ...none, lost: true, picture: 580, reports: 1 }, 580];
    for (let s = 0; s < 14; s++) {
      await vi.advanceTimersByTimeAsync(1000);
      tell(0.4);
      await link.stats();
    }
    expect(filmed).toBe(false);
    expect(heard()).toBeGreaterThan(3);
    // (whatever they send)
    for (const odd of [undefined, null, 'much', -4, 1e9]) tell(odd);
    // now all arrives, only later: the way has become longer
    more = { ...none };
    await wait(35);
    expect(filmed).toBe(true);
    link.close();
  });

  it('that line loses the connection for a moment: found again, it is as narrow as it was; another one is not', async () => {
    [way, rtt] = ['wifi', 40];
    more.address = '192.0.2.7';
    const { link, wait } = connected();
    await wait(10);
    more = { ...more, lost: true, picture: 580, reports: 1 };
    await wait(15);
    const narrow = asSound;
    expect(narrow).toBeLessThan(128_000);
    way = 'wifi, once more';
    await wait(2.5);
    expect(asSound).toBe(narrow);
    [way, more] = ['phone', { ...none, address: '198.51.100.9' }];
    await wait(2.5);
    expect(asSound).toBe(128_000);
    link.close();
  });

  it('that line in Firefox, which does not say whose address it found: nor is it a wide one after each search', async () => {
    [way, rtt] = ['wifi', 40];
    more.address = '(redacted)';
    const { link, wait } = connected();
    await wait(10);
    more = { ...more, lost: true, picture: 580, reports: 1 };
    await wait(30);
    for (let i = 0; i < 20; i++) {
      way = `wifi, search ${i}`;
      await wait(5);
      expect([asSound, asked.at(-1)], way).toEqual([64_000, 75_000]);
    }
    link.close();
  });

  it('through a relay, whose address is the same whatever is behind it: their new network may be further away', async () => {
    [way, rtt, reported] = ['relayed', 20, 20];
    more = { ...none, address: '192.0.2.99' };
    const { link, wait } = connected();
    await wait(30);
    expect(asSound).toBe(128_000);
    // (the first reports are still about the way before)
    [asSound, way, rtt] = [0, 'relayed, once more', 160];
    await wait(60);
    expect(asSound).toBe(0);
    link.close();
  });

  it('a file is sent: that it leaves the line little room does not make the sound smaller, a narrow line does', async () => {
    [way, rtt] = ['wifi', 40];
    more.room = 900_000;
    const { link, wait } = connected();
    await wait(10);
    more = { ...more, room: 280_000, file: 1 };
    await wait(30);
    expect(asSound).toBe(128_000);
    // it has gone, and the browser needs a moment to see that there is room again
    more = { ...more, file: 0 };
    await wait(5);
    more.room = 900_000;
    await wait(10);
    expect(asSound).toBe(128_000);
    more.room = 280_000;
    await wait(10);
    expect(asSound).toBe(96_000);
    link.close();
  });

  it('a third person gets the score: nor does that make the sound smaller for the second', async () => {
    [way, rtt] = ['wifi', 40];
    more.room = 900_000;
    const [second, third] = [connected(), connected()];
    fileFor = made;
    const both = async (s: number) => {
      for (let i = 0; i < s; i += 2.5) await Promise.all([third.link.stats(), second.wait(2.5)]);
    };
    await both(10);
    more = { ...more, room: 280_000, file: 1 };
    asSound = 0;
    await both(30);
    // (nothing new was asked for)
    expect(asSound).toBe(0);
    second.link.close();
    third.link.close();
  });

  it('their Wi-Fi is gone for three seconds: what plays in time with their sound does not jump, and jump back', async () => {
    const { link } = connected();
    const buffer = async () => (await link.stats())!.bufferMs;
    // (from the first look on)
    expect(await buffer()).toBe(70);
    for (const there of [true, false, false, true, true]) {
      coming = there;
      await vi.advanceTimersByTimeAsync(1000);
      expect(await buffer()).toBe(70);
    }
    link.close();
  });

  it('on an older iPad: how much of their sound comes, and how long it waits, is true', async () => {
    [sound, safari16] = [0, true];
    const { link } = connected();
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(1000);
      const { audioInKbps, bufferMs } = (await link.stats())!;
      if (i) expect([audioInKbps, bufferMs]).toEqual([192, 70]);
    }
    safari16 = false;
    link.close();
  });

  it('in Firefox, which counts anew when the picture changes its size: the panel never shows less than nothing', async () => {
    sound = 100;
    const { link } = connected();
    for (const from of [100, 0, 1]) {
      sound = from;
      await vi.advanceTimersByTimeAsync(1000);
      const { audioInKbps, videoOut } = (await link.stats())!;
      expect(audioInKbps ?? 0).toBeGreaterThanOrEqual(0);
      expect(videoOut?.kbps ?? 0).toBeGreaterThanOrEqual(0);
    }
    link.close();
  });

  it('the picture stays as good as it was, though the way is longer; and a queue on it still counts', async () => {
    [way, rtt] = ['wifi', 20];
    const { link, wait } = connected();
    await wait(60);
    expect(asked.at(-1)).toBe(WANT);
    asked = [];
    [way, rtt] = ['phone', 100];
    await wait(60);
    expect(asked.every((bps) => bps === WANT)).toBe(true);
    // a queue there: twice its usual time
    rtt = 200;
    await wait(5);
    expect(asked.at(-1)).toBeLessThan(WANT);
    // and off to another network while the picture is held back: it starts there as asked
    [way, rtt] = ['cable', 15];
    await wait(2.5);
    expect(asked.at(-1)).toBe(WANT);
    link.close();
  });
});

describe('latency guard timing', () => {
  it('one spike costs one halving, and recovery takes the same time whether measurements come every 1 s or 5 s', () => {
    for (const every of [1000, 5000]) {
      const g = new LatencyGuard();
      let t = 0;
      for (; t < 30_000; t += every) g.sample(20, t, WANT);
      g.sample(200, t, WANT);
      expect(g.cap).toBe(WANT / 2);
      const start = t;
      while (g.cap !== Infinity && t < start + 120_000) {
        t += every;
        g.sample(20, t, WANT);
      }
      expect(g.cap).toBe(Infinity);
      expect(t - start).toBeLessThanOrEqual(20_000);
    }
  });
});
