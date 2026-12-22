import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { orStop, sleep, Stopped } from '../../src/lab/stop.ts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('Stop in the sound lab', () => {
  it('ends the wait at once, not at the end of the step', async () => {
    const stop = new AbortController();
    const heard = vi.fn();
    const step = sleep(10_000, stop.signal).then(heard, heard);
    await vi.advanceTimersByTimeAsync(300);
    expect(heard).not.toHaveBeenCalled();
    stop.abort();
    await step;
    expect(heard.mock.calls[0][0]).toBeInstanceOf(Stopped);
    // and nothing is left ticking
    expect(vi.getTimerCount()).toBe(0);
  });

  it('starts nothing more once pressed', async () => {
    const stop = new AbortController();
    stop.abort();
    await expect(sleep(1, stop.signal)).rejects.toBeInstanceOf(Stopped);
    await expect(orStop(Promise.resolve('microphone'), stop.signal)).rejects.toBeInstanceOf(Stopped);
    await expect(orStop(Promise.reject(new Error('late')), stop.signal)).rejects.toBeInstanceOf(Stopped);
  });

  it('left alone, a step ends in its time and a failure is said as it is', async () => {
    const { signal } = new AbortController();
    const done = vi.fn();
    void sleep(500, signal).then(done);
    await vi.advanceTimersByTimeAsync(499);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalled();
    await expect(orStop(Promise.reject(new Error('no microphone')), signal)).rejects.toThrow('no microphone');
  });
});
