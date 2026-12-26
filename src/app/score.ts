// The shared score: one person opens a PDF or a picture, everyone sees it large, on the same page, and anyone can
// write on it (pen, highlighter, text), each in their own colour. The file travels once over the file channel (src/
// app/shared-file.ts), which score is open and its page as one shared state (src/app/shared-state.ts); the ink as
// small messages, while it is being drawn too (the others see the pen move). Deleted ink is remembered by id so that
// someone reconnecting with an older copy cannot bring it back.

import { computed, signal, type ReadonlySignal } from '@preact/signals';
import { inSlices, quantize, simplify, validInk, type Ink, type Stroke } from '../media/ink-core.ts';
import { isImage, isPdf, openScore, type ScoreDoc } from '../media/pdf.ts';
import { annotatedName, exportAnnotated } from '../media/pdf-export.ts';
import { keep } from '../media/library.ts';
import { newId } from './chat.ts';
import { toast } from './notify.ts';
import { t } from './i18n.ts';
import { log } from './log.ts';
import { SharedState } from './shared-state.ts';
import { shortName } from './files.ts';
import { SharedFile, type FileHost, type FileMeta, type HeldFile } from './shared-file.ts';

export const MAX_SCORE_BYTES = 60 * 1024 * 1024;

export type ScoreMeta = FileMeta;
/** What the score needs of the lesson (the session in the app). */
export type ScoreHost = FileHost;

interface Open {
  /** the score shown (null: closed for everyone) */
  id: string | null;
  name: string;
  page: number;
  /** who opened it ('': an older page does not say) */
  owner: string;
}

/** a score as it was when it was closed */
interface Closed {
  score: Open;
  /** null: it was still on its way here (the others have it) */
  file: HeldFile | null;
  ink: Ink[];
}

type Undo = { add: Ink } | { del: Ink[] };

/** how often a stroke being drawn is sent (ms) */
const LIVE_EVERY_MS = 50;
/** and no more than this many characters a ms: it is sent whole each time, and a long one would take the connection
 * from the sound (about 200 kbit/s to each person) */
const LIVE_PER_MS = 25;
/** a message holds at most this much ink, or this many ids (a browser may close the channel over a larger one) */
const SLICE_CHARS = 40 * 1024;
const SLICE_IDS = 2000;
/** ink that came before the word about its score: this many messages are kept for it */
const MAX_AHEAD = 400;
/** someone's ink still differs from this side's when they say again what they have: asked for (what was only on its way
 * has arrived by then) */
const ASK_INK_AFTER = 2;

export class Score {
  private readonly state: SharedState<Open>;
  private readonly files: SharedFile<ScoreDoc>;
  readonly shared;
  /** the score's file here (still opening, or not readable here, too) */
  readonly file;
  readonly doc;
  readonly failed;
  readonly unopened;
  readonly awaited;
  /** it could not be opened because it wants a password (as pdf.js says) */
  readonly locked: ReadonlySignal<boolean>;
  /** finished ink, in drawing order */
  readonly ink = signal<Ink[]>([]);
  /** strokes others are drawing right now */
  readonly live = signal<Stroke[]>([]);
  /** there is ink that was not saved on this device: with the last person here it would be gone */
  readonly unsaved = computed(() => this.ink.value.length > 0 && this.ink.value !== this.saved.value);
  private readonly saved = signal<Ink[]>([]);
  /** it is being saved as a PDF: a few seconds, for many pages */
  readonly saving = signal(false);
  readonly incoming;
  readonly canUndo = signal(false);
  readonly canRedo = signal(false);

  private gone = new Set<string>();
  private undos: Undo[] = [];
  private redos: Undo[] = [];
  /** the stroke being drawn here, as last given to drawing() */
  private stroke: Stroke | null = null;
  private liveNextAt = 0;
  private liveTimer: ReturnType<typeof setTimeout> | null = null;
  private ahead: { from: string; msg: Record<string, unknown> }[] = [];
  /** how much ink each person says they have, when it is not what is here, and how often they said so */
  private differs = new Map<string, { ink: string; times: number }>();
  /** the score whose ink was put away here, the last one */
  private left: string | null = null;

  constructor(private host: ScoreHost) {
    this.state = new SharedState<Open>(host, {
      name: 'sc',
      nothing: () => ({ id: null, name: '', page: 0, owner: '' }),
      // (whoever has not got the file asks someone who has)
      write: ({ id, name, page, owner }) => {
        return { id, name, page, owner, has: this.files.has(id), ink: this.inkSize() };
      },
      read: (msg) => {
        const id = msg.id === null ? null : typeof msg.id === 'string' ? msg.id.slice(0, 40) : undefined;
        if (id === undefined) return null;
        const page = Math.max(0, Math.min(5000, Math.round(Number(msg.page) || 0)));
        const owner = typeof msg.owner === 'string' ? msg.owner.slice(0, 40) : '';
        return { id, name: shortName(String(msg.name ?? '')), page, owner };
      },
      way: (a, b) => (a.id === b.id ? Math.sign(b.page - a.page) : 0),
    });
    this.files = new SharedFile<ScoreDoc>(host, {
      what: 'score',
      open: (f) => openScore(f.blob, f.name),
      free: (d) => d.close(),
      arrived: (f, from) => this.arrived(f, from),
      // (to open again next time)
      opened: () => {
        const f = this.files.file.peek()!;
        void keep('score', f.name, f.blob);
      },
      closed: () => {},
      failed: (_f, e) => log('score could not open', e),
    });
    this.shared = this.state.now;
    this.file = this.files.file;
    this.doc = this.files.doc;
    this.failed = this.files.failed;
    this.unopened = this.files.unopened;
    this.awaited = this.files.awaited;
    this.locked = computed(() => this.files.failed.value?.name === 'PasswordException');
    this.incoming = this.files.incoming;
  }

  /** May this side open, close or turn the pages (musicians; the host while holding the controls)? Anyone in the lesson
   * may write on them (an observer too: a question, circled). */
  get canControl(): boolean {
    return this.state.canControl;
  }

  // ------------------------------------------------------------------------------------------- the file

  /** Open a PDF or a picture from this device, for everyone. */
  load(f: globalThis.File): boolean {
    if (!this.canControl) {
      this.state.sayHeld();
      return false;
    }
    if (f.size > MAX_SCORE_BYTES) {
      toast({ kind: 'warn', title: t('File too large'), body: t('Scores can be up to 60 MB.') });
      return false;
    }
    if (!isPdf(f.type, f.name) && !isImage(f.type, f.name)) {
      toast({ kind: 'warn', title: t('Not a score'), body: t('Choose a PDF, or a photo of the page.') });
      return false;
    }
    const file: HeldFile = { id: newId(), name: shortName(f.name), size: f.size, mime: f.type, blob: f };
    const before = this.asItIs();
    this.resetInk();
    this.left = before?.score.id ?? this.left;
    this.files.give(file);
    this.state.change({ id: file.id, name: file.name, page: 0, owner: this.host.selfId() });
    this.files.share();
    if (before?.ink.length) this.offerBack(before);
    return true;
  }

  /** Close it, for everyone. */
  close(): void {
    const before = this.asItIs();
    if (!before || !this.state.change({ id: null, name: '', page: 0, owner: '' })) return;
    this.resetInk();
    this.left = before.score.id;
    this.files.want(null);
    this.offerBack(before);
  }

  /** The score as it is here, or was a moment ago. (With its file: the offer to take it back may wait on the screen longer
   * than a closed file is kept.) */
  private asItIs({ id, name, page, owner }: Open = this.shared.peek()): Closed | null {
    const file = this.file.peek();
    return id ? { score: { id, name, page, owner }, file: file?.id === id ? file : null, ink: this.ink.peek() } : null;
  }

  /** One tap closes it, and takes the page and everyone's writing with it: whoever did it can take it back for a moment.
   * So can the others when something was written on it (`by`: who closed it). */
  private offerBack({ score, file, ink }: Closed, by = ''): void {
    const title = by
      ? t('{name} closed the score, with what was written on it', { name: by })
      : ink.length
        ? t('The score was closed, with what was written on it')
        : t('The score was closed');
    this.state.offerBack(score.id!, title, () => {
      // (also when another one was opened since. That may be written on too, by now)
      const before = this.asItIs();
      this.resetInk();
      if (file) this.files.give(file);
      else this.files.want(score.id);
      this.state.change(score);
      this.files.shareBack();
      this.put(ink);
      this.sendInk();
      if (before?.ink.length) this.offerBack(before);
    });
  }

  /** The next page, or the one before. (Both read, and both turn it at its last bar: one page, not two.) */
  turn(by: 1 | -1): void {
    const pages = this.doc.peek()?.pages ?? 0;
    // (the score may have fewer pages here than its author's page says)
    if (!this.state.pressedAsWell(by)) this.setPage(Math.min(this.shared.peek().page, pages - 1) + by);
  }

  setPage(page: number): void {
    const s = this.shared.peek();
    // (before it is open here, how many pages it has is not known)
    const doc = this.doc.peek();
    if (!s.id || !doc) return;
    const p = Math.max(0, Math.min(doc.pages - 1, Math.round(page)));
    if (p !== s.page) this.state.change({ page: p });
  }

  /** It could not be opened here: again (what opens a PDF is loaded the first time, and that may have failed). */
  retry(): void {
    this.files.retry();
  }

  /** Save the score with everyone's ink, as a PDF on this device. */
  async save(): Promise<void> {
    const f = this.file.peek();
    if (!f || this.saving.peek()) return;
    let blob: Blob;
    const ink = this.ink.peek();
    this.saving.value = true;
    try {
      blob = await exportAnnotated(f.blob, f.name, ink);
    } catch (e) {
      log('score could not be saved', e);
      toast({
        kind: 'warn',
        title: t('The score could not be saved'),
        body: t('What was written is still here. Please try again.'),
      });
      return;
    } finally {
      this.saving.value = false;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = annotatedName(f.name, t('annotated'));
    document.body.appendChild(a);
    a.click();
    a.remove();
    this.saved.value = ink;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  // ------------------------------------------------------------------------------------------- ink

  /** A stroke being drawn here (the same object, growing): shown to the others as it grows, a few times a second. */
  drawing(s: Stroke): void {
    this.stroke = s;
    if (this.liveTimer) return;
    const wait = this.liveNextAt - performance.now();
    if (wait <= 0) this.sendLive();
    else this.liveTimer = setTimeout(() => this.sendLive(), wait);
  }

  /** The stroke as it is now (not as it was when it was last given), whole: the others have what they need of it
   * whatever they missed. */
  private sendLive(): void {
    this.liveTimer = null;
    const s = this.stroke;
    if (!s) return;
    const ink = { ...s, pts: quantize(simplify(s.pts, 0.0004)) };
    this.liveNextAt = performance.now() + Math.max(LIVE_EVERY_MS, (ink.pts.length * 7) / LIVE_PER_MS);
    this.tellInk({ op: 'live', ink }, undefined, true);
  }

  private endLive(): void {
    if (this.liveTimer) clearTimeout(this.liveTimer);
    this.liveTimer = null;
    this.stroke = null;
  }

  /** Ink goes with its score's id: what crosses a change of score on the way does not land on the next one. */
  private tellInk(msg: Record<string, unknown>, to?: string, fleeting?: boolean): void {
    this.host.send({ t: 'sc-ink', score: this.shared.peek().id, ...msg }, to, fleeting);
  }

  /** How much ink there is, and how much was taken away: the same on every side when all of it arrived. */
  private inkSize(): string {
    return `${this.ink.peek().length}/${this.gone.size}`;
  }

  /** Someone said how much ink they have. What was written while a connection was down is missing here when its author
   * left before it came back: those who have it are asked for it. Once for each difference: it may be one that asking
   * does not settle. */
  private compareInk(from: string, ink: unknown): void {
    if (typeof ink !== 'string') return;
    if (ink === this.inkSize()) return void this.differs.delete(from);
    const was = this.differs.get(from);
    const times = was?.ink === ink ? was.times + 1 : 1;
    this.differs.set(from, { ink, times });
    // (it was opened or closed here just as someone turned its page, and they were first: it is back, without its ink)
    const back = this.left === this.shared.peek().id;
    if (back) this.left = null;
    if (back || times === ASK_INK_AFTER) this.tellInk({ op: 'ask' }, from);
  }

  /** All the ink there is, and what was taken away, in messages small enough for any browser. */
  private sendInk(to?: string): void {
    const gone = [...this.gone];
    for (let i = 0; i < gone.length; i += SLICE_IDS)
      this.tellInk({ op: 'all', list: [], gone: gone.slice(i, i + SLICE_IDS) }, to);
    for (const list of inSlices(this.ink.peek(), SLICE_CHARS)) this.tellInk({ op: 'all', list, gone: [] }, to);
  }

  /** A stroke begun here is not kept: the others, who may have seen it grow, take it away. */
  drop(s: Stroke): void {
    this.endLive();
    if (!this.shared.peek().id) return;
    // (gone here as well: whoever compares what they have with us finds the same)
    this.gone.add(s.id);
    this.tellInk({ op: 'del', ids: [s.id] });
  }

  /** A stroke or a text finished here. */
  add(k: Ink): void {
    this.endLive();
    if (!this.shared.peek().id) return;
    this.put([k]);
    this.tellInk({ op: 'add', ink: k });
    this.push({ add: k });
  }

  /** The eraser took these (anyone's). */
  erase(ids: string[]): void {
    const taken = this.ink.peek().filter((k) => ids.includes(k.id));
    if (!taken.length) return;
    this.remove(taken.map((k) => k.id));
    this.tellInk({ op: 'del', ids: taken.map((k) => k.id) });
    this.push({ del: taken });
  }

  undo(): void {
    let u = this.undos.pop();
    // (what one wrote and someone else has erased since is gone already: a press that does nothing is no undo)
    while (u && 'add' in u && this.gone.has(u.add.id)) u = this.undos.pop();
    if (!u) return this.flags();
    this.redos.push(u);
    this.apply(u, true);
    this.flags();
  }

  redo(): void {
    const u = this.redos.pop();
    if (!u) return;
    this.undos.push(u);
    this.apply(u, false);
    this.flags();
  }

  private apply(u: Undo, back: boolean): void {
    // undoing an add takes it away; undoing an erase brings the ink back (under new ids: the old ones are gone
    // for good, everywhere)
    if ('add' in u) {
      if (back) {
        this.remove([u.add.id]);
        this.tellInk({ op: 'del', ids: [u.add.id] });
      } else {
        this.put(this.again([u.add]));
        this.tellInk({ op: 'add', ink: u.add });
      }
    } else if (back) {
      this.put(this.again(u.del));
      // (a whole page of writing, taken away by mistake: said at once, not stroke by stroke, or the others draw the page
      // again as many times)
      for (const list of inSlices(u.del, SLICE_CHARS)) this.tellInk({ op: 'all', list, gone: [] });
    } else {
      this.remove(u.del.map((k) => k.id));
      this.tellInk({ op: 'del', ids: u.del.map((k) => k.id) });
    }
  }

  /** Ink to bring back, under new ids: every step that speaks of it (this one too) speaks of the new ones. (The new one
   * follows from the old one: two who erased the same stroke, and both take that back, have it once.) */
  private again(list: Ink[]): Ink[] {
    const next = new Map<string, Ink>(list.map((k) => [k.id, { ...k, id: this.following(k.id) }]));
    const swap = (k: Ink) => next.get(k.id) ?? k;
    for (const u of [...this.undos, ...this.redos]) {
      if ('add' in u) u.add = swap(u.add);
      else u.del = u.del.map(swap);
    }
    return [...next.values()];
  }

  /** abc, abc~1, abc~2: the first that was not taken away as well */
  private following(id: string): string {
    const [, first, n] = /^([\s\S]*?)(?:~(\d{1,6}))?$/.exec(id)!;
    let next = Number(n ?? 0) + 1;
    while (this.gone.has(`${first}~${next}`)) next++;
    return `${first}~${next}`;
  }

  private push(u: Undo): void {
    this.undos.push(u);
    if (this.undos.length > 200) this.undos.shift();
    this.redos = [];
    this.flags();
  }

  private flags(): void {
    this.canUndo.value = this.undos.length > 0;
    this.canRedo.value = this.redos.length > 0;
  }

  private put(list: Ink[]): void {
    const given = list.filter((k) => !this.gone.has(k.id));
    // (what is here already is said again after every reconnection: the ink is the same, and as saved as it was)
    const here = new Set(this.ink.peek().map((k) => k.id));
    const fresh = given.filter((k) => !here.has(k.id));
    if (fresh.length) this.ink.value = [...this.ink.peek(), ...fresh];
    // a finished stroke replaces its live version
    const ids = new Set(given.map((k) => k.id));
    if (this.live.peek().some((s) => ids.has(s.id))) this.live.value = this.live.peek().filter((s) => !ids.has(s.id));
  }

  private remove(ids: string[]): void {
    for (const id of ids) this.gone.add(id);
    const set = new Set(ids);
    if (this.ink.peek().some((k) => set.has(k.id))) this.ink.value = this.ink.peek().filter((k) => !set.has(k.id));
    this.live.value = this.live.peek().filter((s) => !set.has(s.id));
  }

  private resetInk(): void {
    this.endLive();
    this.ink.value = [];
    this.live.value = [];
    this.gone.clear();
    this.differs.clear();
    this.undos = [];
    this.redos = [];
    this.flags();
  }

  // ------------------------------------------------------------------------------------------- messages

  onControl(from: string, msg: Record<string, unknown>): void {
    if (msg.t === 'sc-ink') {
      if (this.host.peers().some((p) => p.id === from)) this.onInk(from, msg);
      return;
    }
    const was = this.state.receive(from, msg);
    const s = this.shared.peek();
    if (was && was.id !== s.id) {
      // another score: the one here (and its ink) is over
      const had = this.files.has(was.id);
      const before = this.asItIs(was);
      this.resetInk();
      if (this.left !== s.id) this.left = was.id ?? this.left;
      this.files.want(s.id);
      const name = this.state.nameOf(s.by) || this.state.nameOf(from);
      const written = !!before?.ink.length;
      if (written) this.offerBack(before, name);
      // (whoever may have it back is told by that message)
      if (!s.id && had) this.host.note(t('{name} closed the score', { name }), written && this.canControl);
      for (const a of this.ahead.splice(0)) if (a.msg.score === s.id) this.onInk(a.from, a.msg);
    }
    this.files.told(from, typeof msg.id === 'string' ? msg.id : null, msg.has === true);
    if (s.id && msg.id === s.id) this.compareInk(from, msg.ink);
  }

  private onInk(from: string, msg: Record<string, unknown>): void {
    // (a page loaded before this one says no score's id)
    const id = this.shared.peek().id;
    if (typeof msg.score === 'string' && msg.score !== id) {
      // for the score before; or for one that this side has not heard of yet, from someone who has
      if (msg.op !== 'live') this.ahead.push({ from, msg });
      if (this.ahead.length > MAX_AHEAD) this.ahead.shift();
      return;
    }
    if (!id) return;
    switch (msg.op) {
      case 'live': {
        const k = validInk(msg.ink);
        if (!k || k.kind === 'text' || k.by !== from || this.gone.has(k.id)) return;
        const s = k as Stroke;
        this.live.value = [...this.live.peek().filter((x) => x.id !== s.id), s];
        break;
      }
      case 'add': {
        const k = validInk(msg.ink);
        if (k) this.put([k]);
        break;
      }
      case 'del':
        if (Array.isArray(msg.ids))
          this.remove(msg.ids.filter((x): x is string => typeof x === 'string').slice(0, 5000));
        break;
      case 'ask':
        this.sendInk(from);
        break;
      case 'all': {
        // a newcomer's copy: what is deleted anywhere stays deleted
        if (msg.score !== id) return;
        if (Array.isArray(msg.gone))
          this.remove(msg.gone.filter((x): x is string => typeof x === 'string').slice(0, 20000));
        if (Array.isArray(msg.list)) this.put(msg.list.map(validInk).filter((k): k is Ink => !!k));
        break;
      }
    }
  }

  /** Someone joined or connected again: the score, where it is, and the ink so far. */
  onConnected(id: string): void {
    this.files.connected(id);
    this.state.tell(id);
    if (this.shared.peek().id) this.sendInk(id);
  }

  /** They said who they are, on a new connection. */
  introduced(id: string): void {
    this.files.introduced(id);
  }

  /** Said again, to everyone (see shared-state.ts). */
  tell(): void {
    this.state.tell();
  }

  onNeed(from: string, id: string): void {
    this.files.asked(from, id);
  }

  receiving(from: string, meta: ScoreMeta): void {
    this.files.receiving(from, meta);
  }

  progress(from: string, progress: number): void {
    this.files.progress(from, progress);
  }

  received(from: string, meta: ScoreMeta, blob: Blob | null): void {
    this.files.received(from, meta, blob);
  }

  private arrived(f: HeldFile, from: string): void {
    // the others know that this side has it too
    this.state.tell();
    // said by the name of who opened it, whoever happens to send it: to someone who joined later, or to whoever opened
    // it themselves and has just reloaded the page (then there is nothing to say)
    const { owner } = this.shared.peek();
    const name = this.state.nameOf(owner || from);
    if (name) this.host.note(t('{name} shared a score: {file}', { name, file: f.name }));
  }

  peerGone(id: string): void {
    this.files.peerGone(id);
    this.differs.delete(id);
    if (this.live.peek().some((s) => s.by === id)) this.live.value = this.live.peek().filter((s) => s.by !== id);
  }

  /** Leaving the lesson: nothing is kept. */
  clear(): void {
    this.files.clear();
    this.resetInk();
    this.ahead = [];
    this.left = null;
    this.state.clear();
  }
}
