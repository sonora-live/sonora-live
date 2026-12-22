// What is open on screen: the sheets, the menus, the side panel, and where the Tab key goes in a sheet.
import { afterEach, describe, expect, it } from 'vitest';
import { settings } from '../../src/app/settings.ts';
import { wrapTab } from '../../src/ui/focus.ts';
import {
  closeAll,
  closeSheetOfOthers,
  draft,
  menu,
  openSettings,
  panel,
  sheet,
  showPanel,
  soundFrom,
  toggleChat,
  toggleMenu,
} from '../../src/ui/state.ts';

afterEach(closeAll);

describe('the sheets', () => {
  it('the sound sheet closes when its person leaves, and no other sheet does', () => {
    sheet.value = { soundFrom: 'leo' };
    expect(soundFrom.value).toBe('leo');
    closeSheetOfOthers(['leo', 'ana']);
    expect(sheet.value).not.toBe(null);
    closeSheetOfOthers(['ana']);
    // (left open and empty, it kept every shortcut from working)
    expect(sheet.value).toBe(null);
    openSettings('video');
    closeSheetOfOthers([]);
    expect(sheet.value).toBe('settings');
  });

  it('one that opens closes the menu it was opened over', () => {
    toggleMenu('more');
    sheet.value = 'share';
    expect(menu.value).toBe(null);
  });
});

describe('the menus of the control bar', () => {
  it('one at a time, the question before leaving among them', () => {
    toggleMenu('leave');
    toggleMenu('rec');
    expect(menu.value).toBe('rec');
    toggleMenu('rec');
    expect(menu.value).toBe(null);
  });
});

describe('the side panel', () => {
  it('the Chat button leads to the chat from the Sound tab, and away from the chat', () => {
    showPanel('sound');
    toggleChat();
    expect(panel.value).toBe('chat');
    expect(settings.peek().chatOpen).toBe(true);
    toggleChat();
    expect(panel.value).toBe(null);
    expect(settings.peek().chatOpen).toBe(false);
  });
});

describe('leaving the lesson', () => {
  it('leaves nothing open, and nothing half written, for the next one', () => {
    sheet.value = 'midi';
    toggleMenu('leave');
    draft.value = 'see you on';
    closeAll();
    expect([sheet.value, menu.value, draft.value]).toEqual([null, null, '']);
  });
});

describe('Tab in an open sheet', () => {
  it('goes round inside it, and is the browser’s everywhere else', () => {
    expect(wrapTab(4, 5, false)).toBe(0);
    expect(wrapTab(0, 5, true)).toBe(4);
    expect(wrapTab(2, 5, false)).toBe(null);
    expect(wrapTab(2, 5, true)).toBe(null);
  });

  it('starts from a text between two buttons, or from outside', () => {
    // between the first and the second: both ways are inside
    expect(wrapTab(0.5, 5, false)).toBe(null);
    expect(wrapTab(0.5, 5, true)).toBe(null);
    // after them all, before them all
    expect(wrapTab(4.5, 5, false)).toBe(0);
    expect(wrapTab(-0.5, 5, true)).toBe(4);
    // one button only
    expect(wrapTab(0, 1, false)).toBe(0);
    expect(wrapTab(0, 1, true)).toBe(0);
  });
});
