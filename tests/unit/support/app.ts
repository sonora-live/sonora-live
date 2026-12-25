// The whole app but its screen, for several people in one test process: every page has a browser of its own
// (browser.ts) and loads the app's modules afresh, as a real one does, so each person has their own settings, their
// own chat, and a reload starts from what the browser kept. Brokers, direct paths and the clock: world.ts.
//
//   const app = new App();
//   const ana = await app.enter('Ana');                      // a new room
//   const ben = await app.enter('Ben', ana.code);            // with her link
//   await app.until(() => ana.sees('Ben') && ben.sees('Ana'));
//   ben.do((s) => s.sendChat('Good morning'));
//
// (Whatever takes time on this clock is not awaited, but waited for with until() or pass().)
//
// For what the session does with the lesson's parts (nothing left on after leaving, nothing sent twice). What is heard
// or drawn needs a browser.

import { vi } from 'vitest';
import type { Session } from '../../../src/app/session.ts';
import type { Settings, settings } from '../../../src/app/settings.ts';
import { browserGlobals, loadTab, Tab } from './browser.ts';
import { Page, pass } from './pages.ts';
import { World, type Someone } from './world.ts';

export class Visitor implements Someone {
  page!: Page;
  session!: Session;
  /** what popped up on their screen since the page was loaded */
  toasts: string[] = [];
  settings!: typeof settings;
  private globals: Record<string, unknown> = {};

  constructor(
    private app: App,
    readonly name: string,
    readonly tab: Tab,
  ) {}

  /** They press the button of a message on their screen (as it is until the page is loaded again). */
  press!: (title: string) => void;

  /** Their hands on the page: whatever is called on the session goes through here. */
  do<T>(what: (s: Session) => T): T {
    return this.page.run(() => what(this.session));
  }

  /** The page loads: every module of the app anew. Straight back into a lesson one was in a moment ago. */
  async load(): Promise<void> {
    this.page = new Page(this.name);
    this.page.lan = this.tab.lan;
    this.globals = loadTab(this.tab, this.page);
    vi.resetModules();
    const [app, preferences, notes] = await this.page.run(() =>
      Promise.all([
        import('../../../src/app/session.ts'),
        import('../../../src/app/settings.ts'),
        import('../../../src/app/notify.ts'),
      ]),
    );
    this.session = app.session;
    this.toasts = [];
    notes.toasts.subscribe((list) => void this.toasts.push(...list.map((x) => x.title)));
    this.press = (title) => {
      const shown = notes.toasts.peek().find((x) => x.title === title);
      if (!shown?.action)
        throw new Error(`no “${title}” with a button among: ${notes.toasts.peek().map((x) => x.title)}`);
      this.do(shown.action.run);
    };
    this.settings = preferences.settings;
    this.do((s) => {
      s.boot();
      if (this.tab.location.search.includes('cam=')) return void s.enterAsCamera();
      const back = s.wasInLesson();
      void this.lobby().then(() => {
        if (back) void s.enter();
      });
    });
    await pass(200);
  }

  /** What the lobby does as it appears (src/ui/Lobby.tsx): the microphone and the camera. */
  private lobby(): Promise<unknown> {
    return this.do((s) => {
      s.restoreMute();
      const { micId, camId, videoQuality: quality } = this.settings.peek();
      return s.media.start({ mode: s.soundMode.peek(), micId, camId, quality, wantVideo: true });
    });
  }

  /** After leaving: back to the lobby, and in again. */
  comeBack(): void {
    this.do((s) => {
      s.toLobby(s.code.peek());
      void this.lobby().then(() => s.enter());
    });
  }

  /** The page is gone: closed or reloaded, or (`crash`) without the time to say goodbye. */
  close(crash = false): void {
    if (!crash) this.tell('window', 'pagehide');
    this.page.close();
    // (the browser gives back what the page had)
    for (const t of this.tab.tracks) t.stop();
    this.tab.screenLocks = 0;
  }

  /** The browser's reload button. */
  async reload(crash = false): Promise<void> {
    this.close(crash);
    await pass(300);
    await this.load();
  }

  /** The laptop sleeps for this long. */
  async sleep(ms: number): Promise<void> {
    this.hide();
    this.page.sleep();
    await pass(ms);
    this.page.wake();
    this.back();
  }

  /** Another tab or app in front of it. */
  hide(): void {
    this.show(false);
  }

  /** And in front again. */
  back(): void {
    this.show(true);
  }

  private show(visible: boolean): void {
    (this.globals.document as { hidden: boolean }).hidden = !visible;
    this.tell('document', 'visibilitychange');
  }

  /** The browser tells the page something. */
  tell(who: 'window' | 'document', event: string): void {
    this.page.run(() => (this.globals[who] as EventTarget).dispatchEvent(new Event(event)));
  }

  get code(): string {
    return this.session.code.peek();
  }

  sees(...names: string[]): boolean {
    const all = this.session.peers.peek();
    const here = all.filter((p) => p.link === 'connected' && p.remote).map((p) => p.info.name);
    return all.length === names.length && names.every((n) => here.includes(n));
  }

  get screen(): string {
    const tiles = this.session.peers.peek().map((p) => `${p.info.name} ${p.link}`);
    return `${this.session.phase.peek()}, ${this.session.roomPhase.peek()}: ${tiles.join(', ') || 'nobody'}`;
  }

  /** The chat as they see it: "Ben: hello", and the lesson's own lines ("Ben (Player) joined the lesson"). */
  get chat(): string[] {
    return this.session.chat.messages
      .peek()
      .map((m) => (m.kind === 'system' ? m.text! : `${m.name}: ${m.text ?? m.file?.name}`));
  }

  /** What was sent to anyone over the direct connections since the page opened, by kind: how often. */
  get sent(): Record<string, number> {
    const n: Record<string, number> = {};
    for (const c of this.app.paths.all)
      if (c.page === this.page)
        for (const m of c.channels.flatMap((ch) => ch.sent)) {
          if (typeof m !== 'string') continue;
          const { t } = JSON.parse(m) as { t: string };
          n[t] = (n[t] ?? 0) + 1;
        }
    return n;
  }
}

export class App extends World<Visitor> {
  constructor(seed = 1) {
    super(seed);
    browserGlobals();
    // the app's own log (src/app/log.ts), for the message of a test that fails
    for (const how of ['debug', 'warn'] as const) vi.spyOn(console, how).mockImplementation((...a) => this.log(...a));
  }

  /** Someone opens the app: with a link to a room (`code`), or without (a new room). Not in the lesson yet.
   * `settings`: what they had chosen before. `browser`: what is special about theirs, and their devices. */
  async open(name: string, code = '', settings: Partial<Settings> = {}, browser: Partial<Tab> = {}): Promise<Visitor> {
    const tab = Object.assign(new Tab(`https://lesson.test/?relay=public#${code}`), browser);
    tab.localStorage.setItem('sonora.settings.v1', JSON.stringify({ name, format: 2, ...settings }));
    const v = new Visitor(this, name, tab);
    this.people.set(name, v);
    await v.load();
    return v;
  }

  /** They open the lesson in a new tab of the same browser (`name`: what the test calls it). */
  again(name: string, of: Visitor): Promise<Visitor> {
    return this.enter(name, of.code, of.settings.peek(), {
      localStorage: of.tab.localStorage,
      channels: of.tab.channels,
    });
  }

  /** `owner` points a phone at the code on their screen: it is in the lesson as their second camera. */
  phone(name: string, owner: Visitor): Promise<Visitor> {
    return this.follow(name, new URL(owner.do((s) => s.phoneCamLink())).search.slice(1), owner.code);
  }

  /** Someone with the link to watch only: in the lesson as an observer. */
  async observer(name: string, code: string): Promise<Visitor> {
    const v = await this.follow(name, 'watch', code);
    void v.do((s) => s.enter());
    return v;
  }

  private async follow(name: string, how: string, code: string): Promise<Visitor> {
    const v = new Visitor(this, name, new Tab(`https://lesson.test/?relay=public&${how}#${code}`));
    this.people.set(name, v);
    await v.load();
    return v;
  }

  /** Someone opens the app and enters. */
  async enter(name: string, code = '', settings: Partial<Settings> = {}, browser: Partial<Tab> = {}): Promise<Visitor> {
    const v = await this.open(name, code, settings, browser);
    let inside = false;
    void v.do((s) => s.enter()).then(() => (inside = true));
    await this.until(() => inside, 15_000);
    return v;
  }
}
