// @vitest-environment jsdom
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MessageCircle } from 'lucide-react';
import { EmptyState, ErrorState, UnavailableState } from './states';

// Built from parts so this file does not match the search it performs.
const CONTAINER_CLASS = '@container' + '/state';
const CHAT_CLASS = 'chat' + '-state';
const SRC = join(__dirname, '../..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(tsx?|css)$/.test(name) ? [path] : [];
  });
}

function blockClasses(html: string, role: string | null): string[] {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const block = role === null ? doc.body.firstElementChild : doc.querySelector(`[role="${role}"]`);
  expect(block).not.toBeNull();
  return block!.className.split(/\s+/);
}

describe('state blocks keep their width in any host', () => {
  it('panel states size from their content, not as inline-size containers', () => {
    const blocks = [
      blockClasses(renderToStaticMarkup(<EmptyState icon={MessageCircle} title="No conversations yet" body="Body" />), null),
      blockClasses(renderToStaticMarkup(<EmptyState icon={MessageCircle} title="Sign in" announce className="px-8" />), 'status'),
      blockClasses(renderToStaticMarkup(<UnavailableState operation="IF_X" status={null} title="Live stats" />), 'status'),
      blockClasses(renderToStaticMarkup(<ErrorState onRetry={() => {}} />), 'alert'),
    ];
    for (const classes of blocks) {
      expect(classes).toEqual(expect.arrayContaining(['flex', 'w-full', 'min-w-0', 'flex-col', 'items-center']));
      expect(classes.filter(name => name.startsWith('@container'))).toEqual([]);
      expect(classes).not.toContain(CHAT_CLASS);
    }
  });

  it('no source names the state container or the chat containment override', () => {
    const hits = sourceFiles(SRC)
      .filter(path => {
        const text = readFileSync(path, 'utf8');
        return text.includes(CONTAINER_CLASS) || text.includes(CHAT_CLASS) || /@[\w-]*\/state:/.test(text);
      })
      .map(path => relative(SRC, path));
    expect(hits).toEqual([]);
  });

  it('the invalid-profile host spans its column so the empty state keeps its width', () => {
    const source = readFileSync(join(SRC, 'widgets/profile/profile-view.tsx'), 'utf8');
    const host = source.match(/<div className="([^"]*)">\s*<EmptyState headingLevel=\{1\} icon=\{UserX\}/);
    expect(host).not.toBeNull();
    expect(host![1].split(/\s+/)).toEqual(expect.arrayContaining(['mx-auto', 'w-full']));
  });
});
