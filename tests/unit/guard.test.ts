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
    for (let t = 11_000; t < 20_000; t += 1000) g.sample(900, t, WANT);
    expect(g.cap).toBe(MIN_VIDEO_BPS);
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
  /** `line(sound)`: the round trip on it while so much is sent, measured every 2 s; the picture is whatever there is */
  function played(g: LatencyGuard, from: number, seconds: number, line: (sound: number) => number, bps?: number) {
    const sent: number[] = [];
    for (let t = from; t < from + seconds; t++) {
      g.look(bps);
      if (t % 2 === 0) g.sample(line(g.soundOf(HIGH)), t * 1000, WANT);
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
  /** seconds of their sound that came so far */
  let sound = 0;
  let coming = true;
  /** Safari before version 17 does not say which sound it is, and counts that of a screen nobody shares as well */
  let safari16 = false;
  class Connection {
    signalingState = 'stable';
    connectionState = 'connected';
    localDescription = { type: 'offer', sdp: '' };
    remoteDescription = { type: 'answer', sdp: '' };
    addTransceiver(kind: string) {
      const encodings = [{} as { maxBitrate?: number; maxFramerate?: number }];
      return {
        mid: null,
        sender: {
          getParameters: () => ({ encodings }),
          setParameters: async (p: { encodings: typeof encodings }) => {
            const [e] = p.encodings;
            if (kind === 'video' && e.maxFramerate) asked.push(e.maxBitrate!);
          },
        },
      };
    }
    createDataChannel = () => ({ readyState: 'open', send() {}, close() {}, onopen: null });
    getTransceivers = () => [];
    close() {}
    async getStats() {
      answers++;
      if (coming) sound += 1;
      return new Map<string, object>([
        ['t', { id: 't', type: 'transport', selectedCandidatePairId: way }],
        ['c', { id: 'c', type: 'local-candidate', candidateType: way === 'relay' ? 'relay' : 'host' }],
        [
          way,
          {
            id: way,
            type: 'candidate-pair',
            localCandidateId: 'c',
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
