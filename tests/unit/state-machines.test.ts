// docs/state-machines.md lists every state in the app, for whoever changes one (a person or a coding agent). A page
// that has gone stale is worse than none, so it is compared with the source: every type named …State, …Phase or
// …Status is there, with exactly its values.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const PAGE = 'docs/state-machines.md';

/**
 * The values of a union, from what follows the `=` of its declaration: words ('off' | 'on'), or objects told apart
 * by their first property ({ is: 'off' } | { is: 'on'; … }). Null for any other type.
 */
function values(code: string): string[] | null {
  // the members, at the outermost level, up to the end of the declaration
  const members: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < code.length; i++) {
    const c = code[i];
    if ('{(<['.includes(c)) depth++;
    else if ('})>]'.includes(c)) depth--;
    else if (depth === 0 && (c === '|' || c === ';')) {
      members.push(code.slice(from, i).trim());
      from = i + 1;
      if (c === ';') break;
    }
  }
  const words = members.filter(Boolean).map((m) => /^(?:\{\s*(?:readonly )?\w+: )?'([^']+)'/.exec(m)?.[1]);
  return words.length > 1 && words.every((w) => w !== undefined) ? [...new Set(words as string[])].sort() : null;
}

/** every state type of the app: "src/media/local.ts MicState" → its values */
function inTheSource(): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const file of readdirSync('src', { recursive: true, encoding: 'utf8' })) {
    if (!/\.tsx?$/.test(file)) continue;
    const path = join('src', file).replaceAll('\\', '/');
    const code = readFileSync(path, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    for (const m of code.matchAll(/^(?:export )?type (\w*(?:State|Phase|Status))(?:<[^=]*>)? =/gm)) {
      const v = values(code.slice(m.index + m[0].length));
      if (v) found.set(`${path} ${m[1]}`, v);
    }
  }
  return found;
}

/** the page's rows: | [`MicState`](../src/media/local.ts) | `off` `opening` … | who changes it | */
function onThePage(): Map<string, string[]> {
  const rows = readFileSync(PAGE, 'utf8').matchAll(/^\| \[`(\w+)`\]\(\.\.\/([^)]+)\) *\|([^|]*)\|/gm);
  return new Map(
    [...rows].map(([, name, path, v]) => [`${path} ${name}`, [...v.matchAll(/`([^`]+)`/g)].map((m) => m[1]).sort()]),
  );
}

test('the page of the state machines says what the source says', () => {
  const source = inTheSource();
  expect(source.size).toBeGreaterThan(5);
  expect(Object.fromEntries(onThePage())).toEqual(Object.fromEntries(source));
});
