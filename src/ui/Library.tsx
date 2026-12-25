// The library, where it is useful: the recent tracks under an empty track player, the recent scores in the score
// picker, everything (with its size) in Settings. One tap opens a file for everyone again.

import { useEffect, useState } from 'preact/hooks';
import { FileMusic, FileText, Trash2 } from 'lucide-preact';
import { day, t, tn } from '../app/i18n.ts';
import { keyboardIsAt, offerUndo, toast } from '../app/notify.ts';
import { size } from './common.tsx';
import {
  fetchItem,
  forget,
  libraryItems,
  librarySize,
  refreshLibrary,
  type LibItem,
  type LibKind,
} from '../media/library.ts';

let loaded = false;
function useLibrary(): LibItem[] {
  useEffect(() => {
    if (!loaded) {
      loaded = true;
      void refreshLibrary();
    }
  }, []);
  return libraryItems.value;
}

/** without its ending, as a chip has it */
const title = (x: LibItem) => x.name.replace(/\.[a-z0-9]+$/i, '');

/** so many are offered at first: the others one tap away (a teacher with twelve pupils, a score each, needs the oldest) */
const RECENT = 6;

/** The files of one kind, the last used first, as chips: a tap opens one (for everyone). */
export function Recent({ kind, onOpen }: { kind: LibKind; onOpen: (f: File) => void }) {
  const [all, setAll] = useState(false);
  const items = useLibrary().filter((x) => x.kind === kind);
  if (!items.length) return null;
  const Icon = kind === 'track' ? FileMusic : FileText;
  const more = items.length > RECENT;
  // (photos of a page often have the same name, all of them: then the day tells which)
  const named = new Map<string, number>();
  for (const x of items) named.set(title(x), (named.get(title(x)) ?? 0) + 1);
  return (
    <div class={`recent ${all && more ? 'all' : ''}`} data-testid={`recent-${kind}`}>
      <span class="recent-lbl">{t('Recent')}</span>
      {(all ? items : items.slice(0, RECENT)).map((it) => (
        <button
          type="button"
          class="recent-chip"
          key={it.id}
          title={`${it.name} · ${day(it.used)}`}
          onClick={() =>
            void fetchItem(it).then((f) => {
              if (f) onOpen(f);
              else toast({ kind: 'warn', title: t('{name} is no longer on this device', { name: it.name }) });
            })
          }
        >
          <Icon size={14} />
          <span>{title(it)}</span>
          {named.get(title(it))! > 1 && <small>{day(it.used)}</small>}
        </button>
      ))}
      {more && (
        <button type="button" class="btn btn-sm btn-ghost" key="more" onClick={() => setAll(!all)}>
          {all ? t('Show fewer') : t('Show all {n}', { n: items.length })}
        </button>
      )}
    </div>
  );
}

async function takeOut(title: string, ids?: string[]): Promise<void> {
  // (asked before the wait: what was pressed goes with the last file)
  const byKeys = keyboardIsAt();
  const back = await forget(ids);
  if (back) offerUndo(title, () => void back(), byKeys);
}

/** Settings: what the library holds, and a way to empty it. */
export function LibrarySection() {
  const items = useLibrary();
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 5);
  return (
    <div class="section">
      <h3>{t('Library on this device')}</h3>
      <p class="lead" style="font-size:13px">
        {items.length
          ? tn(
              items.length,
              '{n} file, {size}: the tracks and scores of your lessons, kept here to reopen with one tap. Never uploaded.',
              '{n} files, {size}: the tracks and scores of your lessons, kept here to reopen with one tap. Never uploaded.',
              { size: size(librarySize(items)) },
            )
          : t('The tracks and scores of your lessons will be kept here, to reopen with one tap. Never uploaded.')}
      </p>
      {items.length > 0 && (
        <>
          <ul class="rec-list" data-testid="library-list">
            {shown.map((it) => (
              <li key={it.id}>
                {it.kind === 'track' ? <FileMusic size={16} /> : <FileText size={16} />}
                <span class="grow">
                  <b>{it.name}</b>
                  <small>{size(it.size)}</small>
                </span>
                <button
                  class="icon-btn"
                  title={t('Delete')}
                  aria-label={t('Delete {name}', { name: it.name })}
                  onClick={(e) => {
                    const row = (e.currentTarget as HTMLElement).closest('li')!;
                    const byKeys = (e.currentTarget as HTMLElement).matches(':focus-visible');
                    const next = row.nextElementSibling ?? row.previousElementSibling;
                    // (the next one: not back to the top of the page)
                    if (byKeys) next?.querySelector('button')?.focus();
                    void takeOut(t('{name} was taken out of the library', { name: it.name }), [it.id]);
                  }}
                >
                  <Trash2 />
                </button>
              </li>
            ))}
          </ul>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            {items.length > 5 && (
              <button class="btn btn-sm btn-ghost" onClick={() => setAll(!all)}>
                {all ? t('Show fewer') : t('Show all {n}', { n: items.length })}
              </button>
            )}
            <button class="btn btn-sm btn-ghost" onClick={() => void takeOut(t('The library was emptied'))}>
              <Trash2 /> {t('Empty the library')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
