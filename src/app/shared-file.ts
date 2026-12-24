// The file behind a shared tool (the track's audio, the score's PDF), on this side. The tool's shared state says which
// file the lesson is about (its id); this gets it here and opens it.
//
//               want(id)            it starts coming           all of it came             it opened
//   none ─────────────────► wanted ─────────────────► arriving ───────────────► opening ───────────────► ready
//    ▲                        ▲ │ asks someone who         │                       ▲  └── it could not ──► failed
//    │                        │ │ has it, then another     │ cut off               │                        │
//    │                        │ └──► again                 │ (they left)           │ retry()                │
//    │                        └────────────────────────────┘                       ├────────────────────────┘
//    │                                                                             └── give(file): from this device
//    └──── want(null), from anywhere; want(another id) goes to `wanted` from anywhere, or straight on when it is coming or
//          has come already (it may overtake the word of what it is; or it was closed a moment ago)
//
// Whoever opens a file sends it to everyone here. Anyone who knows of a file without having it (they joined later,
// reloaded, lost their connection halfway) asks for it: each side says in its state messages whether it has it, so
// the one without it knows whom to ask. Nobody sends a file again because a connection came back (except to a page of
// an older version, which cannot ask: introduced()).

import { batch, computed, signal } from '@preact/signals';
import { inPage } from '../media/library.ts';
import type { PeerView } from './participants.ts';
import type { ToolHost } from './shared-state.ts';

export interface FileMeta {
  id: string;
  name: string;
  size: number;
  mime: string;
}

export interface HeldFile extends FileMeta {
  blob: Blob;
}

export type FileKind = 'track' | 'score';

export interface FileHost extends ToolHost {
  /** ask someone for a file they have (false: nobody there to ask) */
  askFile(to: string, what: FileKind, id: string): boolean;
  /** send a file, to everyone or to one person; the function returned stops sending it */
  sendFile(meta: FileMeta, blob: Blob, to?: string): () => void;
}

export type FileState<D> =
  | { at: 'none' }
  | { at: 'wanted'; id: string }
  | { at: 'arriving'; id: string; from: string; name: string; progress: number }
  | { at: 'opening'; file: HeldFile }
  | { at: 'ready'; file: HeldFile; doc: D }
  | { at: 'failed'; file: HeldFile; why: Error };

/** without an answer, someone (else) is asked again after this */
const ASK_EVERY_MS = 4000;
/** nobody could be asked just now (a connection opening, or being repaired): again after this */
const ASK_SOON_MS = 250;
/** asked again sooner than this, what was sent is still on its way */
const SENT_FRESH_MS = 10_000;
/** a file closed is kept this long, in case it is wanted back (someone's Undo): after that it is asked for again */
export const CLOSED_KEPT_MS = 30_000;

const idOf = <D>(s: FileState<D>): string | null => (s.at === 'none' ? null : 'file' in s ? s.file.id : s.id);
const percent = (p: number) => Math.round(p * 100);
const cannotAsk = (p: PeerView) => !!p.remote && !p.remote.asks;

export class SharedFile<D> {
  readonly state = signal<FileState<D>>({ at: 'none' });
  /** the file here, whether it opened or not */
  readonly file = computed<HeldFile | null>(() => {
    const s = this.state.value;
    return 'file' in s ? s.file : null;
  });
  readonly doc = computed<D | null>(() => {
    const s = this.state.value;
    return s.at === 'ready' ? s.doc : null;
  });
  readonly incoming = computed(() => {
    const s = this.state.value;
    return s.at === 'arriving' ? { name: s.name, progress: s.progress, from: s.from } : null;
  });
  /** the file that is here and does not open (its id): the others are told */
  readonly unopened = computed(() => {
    const s = this.state.value;
    return s.at === 'failed' ? s.file.id : null;
  });
  /** the file that is still on its way here, or being opened (its id): the others are told */
  readonly awaited = computed(() => {
    const s = this.state.value;
    return s.at === 'wanted' || s.at === 'arriving' || s.at === 'opening' ? idOf(s) : null;
  });
  /** it could not be opened: why (null: nothing of the kind) */
  readonly failed = computed(() => {
    const s = this.state.value;
    return s.at === 'failed' ? s.why : null;
  });

  /** who says they have the file wanted, the next to ask first */
  private holders = new Set<string>();
  private askTimer: ReturnType<typeof setTimeout> | null = null;
  /** what each person is sending, wanted or not */
  private coming = new Map<string, { meta: FileMeta; progress: number }>();
  /** what was sent to each person */
  private sent = new Map<string, { id: string; at: number; stop: () => void }>();
  /** a file that arrived before the message about it (a small one can) */
  private early: { file: HeldFile; from: string } | null = null;
  /** closed a moment ago, by id: each may be wanted back */
  private closed = new Map<string, { file: HeldFile; timer: ReturnType<typeof setTimeout> }>();
  /** files that were wanted and no longer are: what still arrives of them is not kept */
  private past = new Set<string>();

  constructor(
    private host: FileHost,
    private tool: {
      what: FileKind;
      open(file: HeldFile): Promise<D>;
      /** release what open() made */
      free(doc: D): void;
      /** all of it came, from someone */
      arrived(file: HeldFile, from: string): void;
      opened(): void;
      /** what was open is not any more */
      closed(): void;
      failed(file: HeldFile, e: unknown): void;
    },
  ) {}

  /** Has this side the file `id`? Said with the state, so that the others know whom to ask. */
  has(id: string | null): boolean {
    return id !== null && this.file.peek()?.id === id;
  }

  // =========================================================================================== transitions

  /** A file from this device (it is sent by share(), once the others were told about it). */
  give(file: HeldFile): void {
    batch(() => {
      this.leave();
      this.open(file);
    });
  }

  /** The lesson is about this file now. */
  want(id: string | null): void {
    if (idOf(this.state.peek()) === id) return;
    // here before the message about it, or closed a moment ago and wanted back
    const early = this.early?.file.id === id ? this.early : null;
    const back = id === null ? undefined : this.closed.get(id)?.file;
    batch(() => {
      this.leave();
      if (id === null) return;
      this.past.delete(id);
      if (early) this.arrived(early.file, early.from);
      else if (back) this.open(back);
      else this.wait(id);
    });
  }

  /** Open again a file that could not be opened (what opens it could not be loaded, say). */
  retry(): void {
    const s = this.state.peek();
    if (s.at === 'failed') this.open(s.file);
  }

  /** Leaving the lesson: nothing is kept. */
  clear(): void {
    this.leave();
    for (const id of [...this.closed.keys()]) this.dropClosed(id);
    this.coming.clear();
    this.past.clear();
  }

  private async load(file: HeldFile): Promise<D> {
    // (the score is annotated for an hour, saved, and sent to who comes later)
    file.blob = await inPage(file.blob);
    return this.tool.open(file);
  }

  private open(file: HeldFile): void {
    const opening: FileState<D> = { at: 'opening', file };
    this.state.value = opening;
    this.load(file).then(
      (doc) => {
        // replaced or closed meanwhile
        if (this.state.peek() !== opening) return this.tool.free(doc);
        this.state.value = { at: 'ready', file, doc };
        this.tool.opened();
      },
      (e) => {
        if (this.state.peek() !== opening) return;
        this.state.value = { at: 'failed', file, why: e instanceof Error ? e : new Error(String(e)) };
        this.tool.failed(file, e);
      },
    );
  }

  private arrived(file: HeldFile, from: string): void {
    this.stopAsking();
    this.open(file);
    this.tool.arrived(file, from);
  }

  /** Without the file: from whoever is sending it already, or asked for. */
  private wait(id: string): void {
    for (const [from, c] of this.coming) {
      if (c.meta.id !== id) continue;
      this.state.value = { at: 'arriving', id, from, name: c.meta.name, progress: c.progress };
      return;
    }
    this.state.value = { at: 'wanted', id };
    this.ask();
  }

  /** From any state to none: what was here is closed, and no longer sent to anyone. */
  private leave(): void {
    const s = this.state.peek();
    this.stopAsking();
    this.holders.clear();
    this.early = null;
    for (const x of this.sent.values()) x.stop();
    this.sent.clear();
    if (s.at === 'none') return;
    this.past.add(idOf(s)!);
    if ('file' in s) {
      const { file } = s;
      this.dropClosed(file.id);
      this.closed.set(file.id, { file, timer: setTimeout(() => this.dropClosed(file.id), CLOSED_KEPT_MS) });
    }
    this.state.value = { at: 'none' };
    if (s.at === 'ready') {
      this.tool.closed();
      this.tool.free(s.doc);
    }
  }

  private dropClosed(id: string): void {
    clearTimeout(this.closed.get(id)?.timer);
    this.closed.delete(id);
  }

  // =========================================================================================== asking

  /** Someone said whether they have the file `id`. */
  told(from: string, id: string | null, has: boolean): void {
    if (id === null || id !== idOf(this.state.peek())) return;
    if (!has) return void this.holders.delete(from);
    this.holders.add(from);
    // they have it: what this side was still to send them is not needed
    const s = this.sent.get(from);
    if (s?.id === id) {
      s.stop();
      this.sent.delete(from);
    }
    if (!this.askTimer) this.ask();
  }

  /** Ask one of those who have it; another one if nothing comes. */
  private ask(): void {
    this.stopAsking();
    const s = this.state.peek();
    if (s.at !== 'wanted') return;
    for (const id of [...this.holders]) {
      if (!this.host.askFile(id, this.tool.what, s.id)) continue;
      // the next time, the others come first
      this.holders.delete(id);
      this.holders.add(id);
      this.askTimer = setTimeout(() => this.ask(), ASK_EVERY_MS);
      return;
    }
    // nobody to ask right now: again when someone says they have it, or in a moment (a connection being repaired)
    if (this.holders.size) this.askTimer = setTimeout(() => this.ask(), ASK_SOON_MS);
  }

  private stopAsking(): void {
    if (this.askTimer) clearTimeout(this.askTimer);
    this.askTimer = null;
  }

  // =========================================================================================== sending

  /** Send the file here to everyone in the lesson. */
  share(): void {
    this.sendTo(() => true);
  }

  /** It was closed, and is wanted back: the others have it still, or ask for it. Not a page of an older version: it kept
   * nothing, and cannot ask. */
  shareBack(): void {
    this.sendTo(cannotAsk);
  }

  private sendTo(whom: (p: PeerView) => boolean): void {
    const f = this.file.peek();
    if (!f) return;
    for (const p of this.host.peers()) {
      // a phone used as someone's camera plays and shows nothing
      if (p.info.of || !whom(p)) continue;
      // (out of reach for a moment: they ask for it when they are back, if they can)
      if (p.link === 'connected' || (p.link === 'reconnecting' && cannotAsk(p))) this.send(p.id, f);
    }
  }

  /**
   * Someone said who they are, on a new connection. A page of an older version cannot ask for the file (it was opened
   * before that update, and the lesson goes on): it is sent, by one of those who have it, the smallest id.
   */
  introduced(id: string): void {
    const f = this.file.peek();
    const p = this.host.peers().find((x) => x.id === id);
    if (!f || !p || p.info.of || !cannotAsk(p)) return;
    if ([...this.holders].every((h) => h > this.host.selfId())) this.send(id, f);
  }

  /** Someone asks for a file this side has. */
  asked(from: string, id: string): void {
    const f = this.file.peek();
    if (!f || f.id !== id || !this.host.peers().some((p) => p.id === from && !p.info.of)) return;
    const s = this.sent.get(from);
    if (s?.id === id && performance.now() - s.at < SENT_FRESH_MS) return;
    this.send(from, f);
  }

  private send(to: string, { blob, ...meta }: HeldFile): void {
    // never twice at once to the same person
    this.sent.get(to)?.stop();
    this.sent.set(to, { id: meta.id, at: performance.now(), stop: this.host.sendFile(meta, blob, to) });
  }

  // =========================================================================================== receiving

  receiving(from: string, meta: FileMeta): void {
    this.coming.set(from, { meta, progress: 0 });
    const s = this.state.peek();
    if (s.at !== 'wanted' || s.id !== meta.id) return;
    this.stopAsking();
    this.wait(meta.id);
  }

  progress(from: string, progress: number): void {
    const c = this.coming.get(from);
    if (c) c.progress = progress;
    const s = this.state.peek();
    // (shown in whole percents: a large file comes in thousands of pieces)
    if (s.at === 'arriving' && s.from === from && percent(progress) !== percent(s.progress))
      this.state.value = { ...s, progress };
  }

  /** All of it came, or it was cut off (null: they left, or stopped sending it). */
  received(from: string, meta: FileMeta, blob: Blob | null): void {
    this.coming.delete(from);
    const s = this.state.peek();
    if (blob) {
      const file = { ...meta, blob };
      if ((s.at === 'wanted' || s.at === 'arriving') && s.id === meta.id) this.arrived(file, from);
      else if (idOf(s) !== meta.id && !this.past.has(meta.id)) this.early = { file, from };
      return;
    }
    if (s.at === 'arriving' && s.from === from) this.wait(s.id);
  }

  // =========================================================================================== people

  /** Their connection opened, or was replaced: what was on its way to them may be lost, so they may ask at once. */
  connected(id: string): void {
    const s = this.sent.get(id);
    if (s) s.at = -Infinity;
  }

  peerGone(id: string): void {
    this.holders.delete(id);
    this.sent.get(id)?.stop();
    this.sent.delete(id);
    this.coming.delete(id);
    const s = this.state.peek();
    if (s.at === 'arriving' && s.from === id) this.wait(s.id);
    // asked and gone: someone else, now
    else if (s.at === 'wanted') this.ask();
  }
}
