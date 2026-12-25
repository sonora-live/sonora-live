// Recording the lesson, on the device of whoever presses Record (what one recording is made of: src/app/take.ts).
// While it is made it goes into this browser's own storage, a second at a time (src/media/recstore.ts): a closed tab
// or a crash loses at most that second, and the next visit offers what was saved. Nothing is uploaded: the files are
// saved on this device when the recording stops.
//
//            start()            it runs              stop(), end(), storage full, the encoder died
//   idle ─────────────► starting ─────► recording ────────────────────────────────────────────────► saving ──► idle
//    ▲                   │  │                                                                       (always: whatever
//    └───────────────────┘  └── stop() or end() meanwhile: nothing was recorded yet, it is given up    fails there)
//      it could not start

import { batch, computed, signal } from '@preact/signals';
import { recordsAac } from '../media/aac.ts';
import { plainMp4 } from '../media/mp4.ts';
import { withDuration } from '../media/webm-duration.ts';
import {
  assemble,
  isStored,
  keptBytes,
  lessonOf,
  listRecordings,
  liveOver,
  liveRecordings,
  markDone,
  outdated,
  removable,
  removeRecording,
  storageLeft,
  type Kept,
  type RecMeta,
} from '../media/recstore.ts';
import { pickMime, SLICE_MS, Take, type TakeHost } from './take.ts';
import { toast } from './notify.ts';
import { settings } from './settings.ts';
import { t, tn } from './i18n.ts';
import { log } from './log.ts';

export interface RecorderHost extends TakeHost {
  /** tell everyone (a 'rec' control message) */
  send(msg: Record<string, unknown>): void;
  note(text: string): void;
  /** someone other than this side may not start a recording now (the host's lock) */
  allowed(): boolean;
}

/** with less room than this, spare copies of recordings already saved make room (about an hour of 720p) */
const ROOM_WANTED = 1200 * 1024 * 1024;
/** with less than this, the person is told (about 20 minutes of 720p) */
const LOW_SPACE = 400 * 1024 * 1024;
/** looked at again this often while recording */
const ROOM_EVERY_MS = 60_000;
const TICK_MS = 500;
const NOTE_EVERY_MS = 2000;

export function extensionOf(mime: string): string {
  return mime.startsWith('audio/webm')
    ? 'webm'
    : mime.startsWith('audio/mp4')
      ? 'm4a'
      : mime.includes('mp4')
        ? 'mp4'
        : 'webm';
}

/** said before a recording begins, and when a video is opened during one */
export const withoutVideo = (): string =>
  t('The YouTube video is not in the recording, neither its picture nor its sound: browsers keep it apart.');

/** a voice that starts later than this after the video says so in its name */
const LATER_MS = 100;

/** "Lesson 2026-11-13 18.05.mp4"; "Lesson 2026-11-13 18.05 - Clara.webm" for one person's sound, and "- Clara (from
 * 12m30.25s)" when it starts later than the video (they came later), to lay it at the right place. */
export function fileName(meta: RecMeta): string {
  const d = new Date(meta.started);
  const p = (n: number) => String(n).padStart(2, '0');
  const when = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}.${p(d.getMinutes())}`;
  const late = meta.offsetMs ?? 0;
  const at = Math.round(late / 10);
  const time = `${Math.floor(at / 6000)}m${((at % 6000) / 100).toFixed(2).padStart(5, '0')}s`;
  const from = late > LATER_MS ? ` (${t('from {time}', { time })})` : '';
  const who = meta.kind === 'voice' ? ` - ${(meta.name ?? t('Someone')).replace(/[\\/:*?"<>|]/g, '')}${from}` : '';
  return `${t('Lesson')} ${when}${who}.${extensionOf(meta.mime)}`;
}

/** someone else recording */
export interface OtherRecording {
  id: string;
  name: string;
}

type RecorderPhase =
  | { at: 'idle' }
  | { at: 'starting'; givenUp: boolean }
  | { at: 'recording'; take: Take }
  /** `left`: the person left the lesson: its chat is not there to tell */
  | { at: 'saving'; take: Take; left: boolean };

export class Recorder {
  private readonly phase = signal<RecorderPhase>({ at: 'idle' });
  /** this side's recording */
  readonly state = computed(() => this.phase.value.at);
  readonly elapsed = signal(0);
  readonly bytes = signal(0);
  /** others recording (everyone is told: nobody is recorded without knowing) */
  readonly others = signal<OtherRecording[]>([]);
  /** whose recording the chat speaks of as going on, and when it began (on their clock: which one it is) */
  private told = new Map<string, number>();
  /** the recordings on this device: interrupted ones to recover, finished ones to save again */
  readonly kept = signal<Kept[]>([]);
  /** those being saved again (their ids): an hour takes a moment to put together */
  readonly resaving = signal<ReadonlySet<string>>(new Set());
  /** why it could not start (shown where it was started) */
  readonly error = signal<string | null>(null);

  /** what is being done: a start or a save (over when it is) */
  private work: Promise<unknown> = Promise.resolve();
  private reading: Promise<void> = Promise.resolve();
  private watched = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private toldLow = false;
  /** room is being made at this moment */
  private making: Promise<boolean> | null = null;
  /** spare copies that went by themselves, so far, and what they took */
  private wentOutdated = { n: 0, bytes: 0 };
  /** the recording that was said to be gone last */
  private toldGone = '';

  /** a large picture besides the cameras (the shared score), set by its view */
  extraPicture: (() => HTMLCanvasElement | null) | null = null;

  constructor(private host: RecorderHost) {}

  // =========================================================================================== one recording

  /** Its menu is open: what takes a moment before the first recording of a visit is done meanwhile. */
  prepare(): void {
    const ctx = this.phase.peek().at === 'idle' && this.host.allowed() && this.host.context();
    if (ctx) void recordsAac(ctx);
  }

  start(): Promise<boolean> {
    if (this.phase.peek().at !== 'idle') return Promise.resolve(false);
    if (!this.host.allowed()) {
      this.error.value = t('The host has locked recording.');
      return Promise.resolve(false);
    }
    // (in the click: Safari starts sound only then)
    if (!pickMime() || !this.host.context()) {
      this.error.value = t('This browser cannot record.');
      return Promise.resolve(false);
    }
    this.error.value = null;
    const p = this.begin();
    this.work = p;
    return p;
  }

  private async begin(): Promise<boolean> {
    const starting: RecorderPhase = { at: 'starting', givenUp: false };
    this.phase.value = starting;
    let take: Take;
    try {
      const { quality, voices } = settings.peek().record;
      const sheet = () => this.extraPicture?.() ?? null;
      const room = () => this.makeRoom(true);
      take = await Take.start(this.host, { quality, voices, sheet, room, onend: (why) => void this.over(why) });
    } catch (e) {
      log('recording failed to start', e);
      this.error.value =
        (e as Error).name === 'QuotaExceededError'
          ? t('There is no room left on this device. Free some space, then record again.')
          : t('The recording could not start.');
      this.phase.value = { at: 'idle' };
      return false;
    }
    if (starting.givenUp) {
      await take.discard();
      this.phase.value = { at: 'idle' };
      return false;
    }
    this.phase.value = { at: 'recording', take };
    this.host.send({ t: 'rec', on: true, since: take.started });
    this.host.note(t('You started recording. Everyone is told.'));
    log('recording', take.id);
    this.toldLow = false;
    let noted = 0;
    let looked = -Infinity;
    const tick = () => {
      batch(() => {
        this.elapsed.value = take.elapsed;
        this.bytes.value = take.bytes;
      });
      if (take.elapsed - noted >= NOTE_EVERY_MS) {
        noted = take.elapsed;
        take.note();
      }
      if (take.elapsed - looked >= ROOM_EVERY_MS) {
        looked = take.elapsed;
        void this.makeRoom();
      }
    };
    this.timer = setInterval(tick, TICK_MS);
    tick();
    if (take.over) void this.over(take.over);
    return true;
  }

  /** Stop, close the files, and save them on this device. */
  stop(): Promise<void> {
    return this.finish(false);
  }

  /** Leaving the lesson: what is being recorded is saved, quietly (the lesson's chat is over). */
  end(): Promise<void> {
    // (the chat is emptied: in the next lesson, it says again who is recording)
    this.told.clear();
    return this.finish(true);
  }

  private async finish(left: boolean): Promise<void> {
    const p = this.phase.peek();
    if (p.at === 'starting') p.givenUp = true;
    else if (p.at === 'saving') p.left ||= left;
    else if (p.at === 'recording') this.work = this.saveAll(p.take, left);
    await this.work;
  }

  /** It ended by itself. */
  private async over(why: 'full' | 'died'): Promise<void> {
    const p = this.phase.peek();
    if (p.at !== 'recording') return;
    // (when the browser has cleared it, that is said instead, as it cannot be saved)
    if (why === 'full' && !(await isStored(p.take.id))) return this.stop();
    if (this.phase.peek() !== p) return;
    if (why === 'full')
      toast({
        kind: 'warn',
        title: t('Storage ran out: the recording was kept up to that point.'),
        body: t('If its file is not in your downloads, free some space, then save it again from Settings → Room.'),
        timeout: 20_000,
      });
    else
      toast({
        kind: 'warn',
        title: t('The recording stopped by itself'),
        body: p.take.bytes
          ? t('What was recorded until then is saved. You can start another one.')
          : t('Nothing was recorded. Start another one, or try another browser.'),
        timeout: 20_000,
      });
    return this.stop();
  }

  private async saveAll(take: Take, left: boolean): Promise<void> {
    const saving: RecorderPhase = { at: 'saving', take, left };
    this.phase.value = saving;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    try {
      this.host.send({ t: 'rec', on: false });
      let lesson = '';
      for (const file of await take.close()) {
        if (!(await this.saveFile(file.meta, () => file.file()))) continue;
        if (file.meta.kind === 'lesson') lesson = fileName(file.meta);
      }
      if (take.cut.size)
        toast({
          kind: 'warn',
          title: t('Not all of {names} is in their own file', { names: [...take.cut].join(', ') }),
          body: t('The browser stopped writing it. The recording of the lesson has all of it.'),
          timeout: 20_000,
        });
      if (saving.left) {
        if (lesson) toast({ kind: 'success', title: t('Your recording is saved on this device'), body: lesson });
      } else if (lesson) {
        // said in the chat too, as the start was (the others get "{name} stopped recording")
        this.host.note(t('You stopped recording: {file} is saved on this device.', { file: lesson }));
      }
    } catch (e) {
      log('recording could not be closed', e);
    } finally {
      take.release();
      batch(() => {
        this.phase.value = { at: 'idle' };
        this.elapsed.value = 0;
        this.bytes.value = 0;
      });
    }
    await this.refresh();
  }

  // =========================================================================================== files

  /** Give a recording to the browser as a file (false: it could not be; it stays here, to try again). */
  private async saveFile(meta: RecMeta, read: () => Promise<{ blob: Blob; pieces: number }>): Promise<boolean> {
    try {
      const got = await read();
      let blob = got.blob;
      if (!blob.size) {
        await removeRecording(meta.id);
        return false;
      }
      // interrupted: its length was noted every few seconds, and each stored piece is a second
      const duration =
        meta.done || meta.ended
          ? (meta.durationMs ?? 0)
          : Math.max(meta.durationMs ?? 0, got.pieces * SLICE_MS - SLICE_MS / 2);
      // MediaRecorder writes its files without their length: players would show none and could not go back in them
      // (only what says so is rewritten: a file of any size)
      const mp4 = meta.mime.includes('mp4') ? await plainMp4(blob, meta.late) : null;
      if (mp4) blob = mp4.file;
      else if (meta.mime.includes('webm') && duration > 0) blob = await withDuration(blob, duration);
      // a file without its sound is a broken recording: said at once, not discovered later
      if (meta.kind === 'lesson' && !(mp4 ? mp4.sounds : await hasSound(blob, meta.mime))) {
        toast({
          kind: 'warn',
          title: t('This recording was saved without its sound. Try again; if it happens again, try another browser.'),
          timeout: 20_000,
        });
        log('recording without sound', meta.mime);
      }
      download(blob, fileName(meta));
      // (from here on it is a spare copy, for two weeks more: the browser may still be copying the file from it. If that
      // cannot be noted, it is offered again)
      await markDone(meta, duration, blob.size).catch((e) => log('recording: not noted as saved', e));
      return true;
    } catch (e) {
      log('recording could not be saved', e);
      if (!(await isStored(meta.id))) {
        // (each person's own sound goes with it: said once)
        if (this.toldGone !== lessonOf(meta.id))
          toast({
            kind: 'warn',
            title: t('This recording is gone: the browser has deleted it'),
            body: t(
              'When a disk is full, browsers may delete what sites keep on it, all at once. Free some space (a few GB), then record again.',
            ),
            timeout: 30_000,
          });
        this.toldGone = lessonOf(meta.id);
        void this.refresh();
        return false;
      }
      toast({
        kind: 'warn',
        title: t('The recording could not be saved as a file'),
        body: t('It is still on this device: try again from Settings → Room.'),
        timeout: 20_000,
      });
      return false;
    }
  }

  /** Save a kept recording as files: again, or what an interruption left to save (once, however often it is pressed). */
  async save(k: Kept): Promise<void> {
    if (this.resaving.peek().has(k.id)) return;
    this.resaving.value = new Set([...this.resaving.peek(), k.id]);
    try {
      for (const m of k.files) if (k.saved || !m.done) await this.saveFile(m, () => assemble(m));
      await this.refresh();
    } finally {
      this.resaving.value = new Set([...this.resaving.peek()].filter((id) => id !== k.id));
    }
  }

  async remove(k: Kept): Promise<void> {
    for (const m of k.files) await removeRecording(m.id);
    await this.refresh();
  }

  /** What is on this device (spare copies go by themselves, in time). */
  refresh(): Promise<void> {
    this.reading = this.reading.then(() => this.read()).catch((e) => log('recordings: storage unavailable', e));
    return this.reading;
  }

  private async read(): Promise<void> {
    const live = await liveRecordings();
    const list = await listRecordings(live);
    const old = outdated(list, Date.now()).filter((k) => !this.resaving.peek().has(k.id));
    for (const k of old) for (const m of k.files) await removeRecording(m.id);
    const { n, bytes } = this.wentOutdated;
    this.wentOutdated = { n: n + old.length, bytes: old.reduce((sum, k) => sum + keptBytes(k), bytes) };
    this.kept.value = list.filter((k) => !old.includes(k));
    // another tab is recording: once it is over (saved, or closed halfway) its recording is seen here
    const mine = this.phase.peek();
    for (const id of live) {
      if (this.watched.has(id) || ('take' in mine && mine.take.id === id)) continue;
      this.watched.add(id);
      void liveOver(id)
        .catch(() => {})
        .then(() => {
          this.watched.delete(id);
          return this.refresh();
        });
    }
  }

  /** A recording needs room: the spare copies of those already saved go first, the oldest first, and the person is told
   * (of an interrupted one, never: it is all there is of it). `full`: a piece was refused, so there is none, whatever
   * the browser says. True when something went. (The video and each person's own sound may ask at the same time.) */
  private async makeRoom(full = false): Promise<boolean> {
    if (this.making && (await this.making)) return true;
    return (this.making ??= this.clearSpare(full).finally(() => (this.making = null)));
  }

  private async clearSpare(full: boolean): Promise<boolean> {
    let left = full ? 0 : await storageLeft();
    if (left === null) return false;
    let gone = 0;
    if (left < ROOM_WANTED) {
      const before = this.wentOutdated;
      await this.refresh();
      gone = this.wentOutdated.n - before.n;
      // (what the browser says may take a while to follow)
      left += this.wentOutdated.bytes - before.bytes;
      const busy = this.resaving.peek();
      for (const k of removable(this.kept.peek(), Date.now())) {
        if (left >= ROOM_WANTED) break;
        if (busy.has(k.id)) continue;
        await this.remove(k);
        left = Math.max(left + keptBytes(k), full ? 0 : ((await storageLeft()) ?? 0));
        gone++;
      }
      if (gone)
        toast({
          kind: 'info',
          title: tn(
            gone,
            'An older recording was removed to make room for this one',
            '{n} older recordings were removed to make room for this one',
          ),
          body: t('Only spare copies kept here are removed: the files you saved stay where they are.'),
          timeout: 12_000,
        });
    }
    // (full, and nothing went: it ends now, and that is said)
    if (left < LOW_SPACE && !this.toldLow && !(full && !gone)) {
      this.toldLow = true;
      toast({
        kind: 'warn',
        title: t('Little space left on this device: the recording may stop early.'),
        timeout: 12_000,
      });
    }
    return gone > 0;
  }

  // =========================================================================================== the others

  /** A 'rec' message: someone started or stopped recording. */
  onControl(from: string, msg: Record<string, unknown>): void {
    const name = this.host.peers().find((p) => p.id === from)?.info.name ?? t('Someone');
    const list = this.others.peek().filter((o) => o.id !== from);
    if (msg.on === true) {
      const since = Number(msg.since) || 0;
      this.others.value = [...list, { id: from, name }];
      if (this.told.get(from) === since) return;
      this.told.set(from, since);
      this.host.note(t('{name} started recording.', { name }));
    } else {
      if (list.length !== this.others.peek().length) this.others.value = list;
      if (this.told.delete(from)) this.host.note(t('{name} stopped recording.', { name }));
    }
  }

  /** Someone new, or connected again: tell them whether this side records. */
  onConnected(send: (msg: Record<string, unknown>) => void): void {
    const p = this.phase.peek();
    send(p.at === 'recording' ? { t: 'rec', on: true, since: p.take.started } : { t: 'rec', on: false });
  }

  /** Their connection is gone, or replaced: whether they (still) record is theirs to say on the next one. */
  peerGone(id: string): void {
    if (this.others.peek().some((o) => o.id === id)) this.others.value = this.others.peek().filter((o) => o.id !== id);
  }
}

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** The file has a sound track (looked for in its header: an MP4's sound handler, a WebM's audio codec). */
export async function hasSound(blob: Blob, mime: string): Promise<boolean> {
  try {
    const head = new TextDecoder('latin1').decode(await blob.slice(0, 256 * 1024).arrayBuffer());
    return mime.includes('webm') ? /A_OPUS|A_VORBIS|A_AAC/.test(head) : head.includes('soun');
  } catch {
    return true;
  }
}
