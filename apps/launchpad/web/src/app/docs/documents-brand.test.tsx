// @vitest-environment jsdom
import React, { type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import DocsLayout from './layout';
import DocsIndexPage from './page';
import { DOC_LINKS } from './doc-links';
import TermsPage from './terms/page';
import PrivacyPage from './privacy/page';
import TrademarkGuidelinesPage from './trademark-guidelines/page';
import DMCAPage from './dmca/page';
import DoNotSellPage from './do-not-sell/page';

type DocumentHref = '/docs/terms' | '/docs/privacy' | '/docs/trademark-guidelines' | '/docs/dmca' | '/docs/do-not-sell';

const DOCUMENTS: ReadonlyArray<{ href: DocumentHref; Page: ComponentType }> = [
  { href: '/docs/terms', Page: TermsPage },
  { href: '/docs/privacy', Page: PrivacyPage },
  { href: '/docs/trademark-guidelines', Page: TrademarkGuidelinesPage },
  { href: '/docs/dmca', Page: DMCAPage },
  { href: '/docs/do-not-sell', Page: DoNotSellPage },
];

const WORD_MARKS = 'The word marks “Sidiora” and “Sidiora.fun”';

type Reason = 'company entity' | 'definition of the company' | 'contact';

/**
 * Every place where a document still says "Sidiora": the product is incipio, the company stays Sidiora.
 * Each entry is a phrase of the rendered text, how often it occurs in that document and why it stays.
 * Longer phrases come before the shorter ones they contain.
 */
const KEPT: ReadonlyArray<{ href: DocumentHref; phrase: string; count: number; reason: Reason; note: string }> = [
  // Terms of Use
  { href: '/docs/terms', phrase: 'Sidiora (“Sidiora”, “we”, “our” or “us”)', count: 1, reason: 'definition of the company', note: 'opening paragraph: who "Sidiora", "we", "our" and "us" are' },
  { href: '/docs/terms', phrase: 'Sidiora Entities', count: 45, reason: 'company entity', note: 'the companies that operate the platform' },
  { href: '/docs/terms', phrase: 'Sidiora Entity', count: 8, reason: 'company entity', note: 'one of the companies; also the defined term in 32' },
  { href: '/docs/terms', phrase: 'SIDIORA ENTITIES', count: 1, reason: 'company entity', note: '7.3 hackathon liability disclaimer' },
  { href: '/docs/terms', phrase: 'SIDIORA ENTITY', count: 1, reason: 'company entity', note: 'opening class action waiver' },
  { href: '/docs/terms', phrase: 'Sidiora Markets', count: 1, reason: 'company entity', note: '32 Sidiora Entity: a company in the list' },
  { href: '/docs/terms', phrase: 'Sidiora Group', count: 1, reason: 'company entity', note: '7.2 information shared within the group of companies' },
  { href: '/docs/terms', phrase: 'Sidiora IP', count: 8, reason: 'company entity', note: '16, 17, 21, 32: intellectual property vested in the Sidiora Entities' },
  { href: '/docs/terms', phrase: 'Sidiora is authorised by you (without any payment, penalty, or liability due by Sidiora', count: 1, reason: 'definition of the company', note: '7.1 the company as the contracting party' },
  { href: '/docs/terms', phrase: 'as Sidiora may reasonably deem fit', count: 1, reason: 'definition of the company', note: '7.1 the company as the contracting party' },
  { href: '/docs/terms', phrase: 'notify Sidiora of any suspected', count: 1, reason: 'definition of the company', note: '12.6 the company as the contracting party' },
  { href: '/docs/terms', phrase: 'in Sidiora’s sole opinion', count: 1, reason: 'definition of the company', note: '21 the company as the contracting party' },
  { href: '/docs/terms', phrase: 'manipulative by Sidiora', count: 1, reason: 'definition of the company', note: '32 Improper Intent: judged by the company' },
  { href: '/docs/terms', phrase: 'affecting you, Sidiora, or', count: 1, reason: 'definition of the company', note: '32 Security Breach: an attack on the company' },
  { href: '/docs/terms', phrase: 'online interfaces operated by Sidiora', count: 1, reason: 'definition of the company', note: '32 Sites: the operator' },
  { href: '/docs/terms', phrase: 'system, operated by Sidiora,', count: 1, reason: 'definition of the company', note: '32 incipio Platform: the operator' },
  { href: '/docs/terms', phrase: 'the official Sidiora account', count: 1, reason: 'contact', note: '29 the account official announcements come from' },
  { href: '/docs/terms', phrase: 'https://t.me/Sidiorafunsupport', count: 1, reason: 'contact', note: '28.1 support handle' },
  // Privacy Notice
  { href: '/docs/privacy', phrase: 'Sidiora and Sidiora Affiliates (collectively, “Sidiora”, “our”, “us” or “we”)', count: 1, reason: 'definition of the company', note: 'opening paragraph: who "Sidiora", "our", "us" and "we" are' },
  { href: '/docs/privacy', phrase: 'rights and interests of Sidiora and its affiliates', count: 1, reason: 'company entity', note: 'How We Use Personal Data' },
  { href: '/docs/privacy', phrase: 'Sidiora is a company with operations throughout the world', count: 1, reason: 'company entity', note: 'Overseas Disclosure and Your Privacy Rights' },
  // Trademark Guidelines
  { href: '/docs/trademark-guidelines', phrase: 'trademarks owned by Sidiora (“incipio Marks”)', count: 1, reason: 'definition of the company', note: 'Our Trademarks: the owner of the marks' },
  { href: '/docs/trademark-guidelines', phrase: WORD_MARKS, count: 1, reason: 'company entity', note: 'Our Trademarks: the registered word marks, the company name and its domain' },
  { href: '/docs/trademark-guidelines', phrase: 'Sidiora Entities', count: 4, reason: 'company entity', note: 'owners of the marks' },
  { href: '/docs/trademark-guidelines', phrase: 'expressly authorised in writing by Sidiora', count: 1, reason: 'definition of the company', note: 'Permitted Uses: the company authorises' },
  { href: '/docs/trademark-guidelines', phrase: 'approved by Sidiora, unless you have received prior written authorisation from Sidiora', count: 1, reason: 'definition of the company', note: 'Prohibited Uses: the company authorises' },
  { href: '/docs/trademark-guidelines', phrase: 'tarnishes Sidiora or', count: 1, reason: 'definition of the company', note: 'Prohibited Uses: the company itself' },
  { href: '/docs/trademark-guidelines', phrase: 'as provided by Sidiora', count: 1, reason: 'definition of the company', note: 'Logo Usage: the company provides the logo' },
  { href: '/docs/trademark-guidelines', phrase: 'Imply that Sidiora endorses', count: 1, reason: 'definition of the company', note: 'Third-Party Tokens and Projects: endorsement by the company' },
  { href: '/docs/trademark-guidelines', phrase: 'determined by Sidiora in its sole discretion', count: 1, reason: 'definition of the company', note: 'Requesting Permission: the company decides' },
  { href: '/docs/trademark-guidelines', phrase: 'Sidiora reserves the right to enforce', count: 1, reason: 'definition of the company', note: 'Enforcement: the company enforces' },
  { href: '/docs/trademark-guidelines', phrase: 'https://t.me/Sidiorafunsupport', count: 1, reason: 'contact', note: 'Requesting Permission: support handle' },
  // DMCA Guidelines
  { href: '/docs/dmca', phrase: 'Sidiora respects the intellectual property rights of others', count: 1, reason: 'definition of the company', note: 'opening paragraph: the company' },
  { href: '/docs/dmca', phrase: 'in which Sidiora may be found', count: 1, reason: 'company entity', note: 'Counter-Notification Procedure: the company as a legal party' },
  { href: '/docs/dmca', phrase: 'Sidiora has adopted a policy', count: 1, reason: 'definition of the company', note: 'Repeat Infringers: the company' },
  { href: '/docs/dmca', phrase: 'https://t.me/Sidiorafunsupport', count: 1, reason: 'contact', note: 'Where to Send Notices: support handle' },
  // Do Not Sell or Share My Personal Information
  { href: '/docs/do-not-sell', phrase: 'Sidiora is committed to respecting the privacy rights', count: 1, reason: 'definition of the company', note: 'opening paragraph: the company' },
  { href: '/docs/do-not-sell', phrase: 'https://t.me/Sidiorafunsupport', count: 2, reason: 'contact', note: 'How to Opt Out and Additional Information: support handle' },
];

const BLOCKS = new Set(['ARTICLE', 'SECTION', 'DIV', 'P', 'H1', 'H2', 'H3', 'H4', 'UL', 'OL', 'LI', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD', 'NAV', 'ASIDE']);
/** The text a reader gets from an element: block boundaries read as a space, runs of white space as one. */
function readText(node: Node): string {
  const parts: string[] = [];
  const walk = (current: Node) => {
    if (current.nodeType === Node.TEXT_NODE) { parts.push(current.textContent ?? ''); return; }
    if (current.nodeType !== Node.ELEMENT_NODE) return;
    const block = BLOCKS.has((current as Element).tagName);
    if (block) parts.push(' ');
    current.childNodes.forEach(walk);
    if (block) parts.push(' ');
  };
  walk(node);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

function render(node: React.ReactNode): HTMLElement {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(node);
  return host;
}

/** Each "Sidiora" left in a text, with the words around it. */
function sidioraIn(text: string): string[] {
  return Array.from(text.matchAll(/.{0,40}sidiora.{0,40}/gi), match => match[0]);
}

const PRODUCT_TERMS = /sidiora\s+(platform|services?|marks?|trade\s*marks?|website|logo|name)\b/i;

test('documentsCallTheProductIncipio', () => {
  for (const { href, Page } of DOCUMENTS) {
    const page = render(<DocsLayout><Page /></DocsLayout>);
    const article = page.querySelector('article.prose-legal')!;
    let text = readText(article);

    // The product's terms name the product.
    expect(text.match(PRODUCT_TERMS)?.[0], href).toBeUndefined();
    expect(text, href).toMatch(/\bincipio\b/);

    // Every "Sidiora" that stays is on the list, as often as the list says.
    for (const { phrase, count } of KEPT.filter(entry => entry.href === href)) {
      expect(text.split(phrase).length - 1, `${href}: ${phrase}`).toBe(count);
      text = text.split(phrase).join(' ');
    }
    expect(sidioraIn(text), href).toEqual([]);

    // The documents' navigation names the terms by the document's own heading.
    const nav = page.querySelector('aside nav[aria-label="Documentation"]')!;
    const terms = DOC_LINKS.find(link => link.href === '/docs/terms')!;
    expect(nav.querySelector('a[href="/docs/terms"]')?.textContent).toBe(terms.label);
    expect(readText(nav)).not.toMatch(/sidiora/i);
  }

  const terms = render(<DocsLayout><TermsPage /></DocsLayout>);
  const heading = terms.querySelector('article.prose-legal h1')?.textContent;
  expect(heading).toBe('Terms of Use');
  expect(DOC_LINKS.find(link => link.href === '/docs/terms')?.label).toBe(heading);
  expect(terms.querySelector('aside nav a[href="/docs/terms"]')?.textContent).toBe(heading);

  // The index, its rows and the way back name the product.
  const index = render(<DocsLayout><DocsIndexPage /></DocsLayout>);
  const indexText = readText(index);
  expect(sidioraIn(indexText)).toEqual([]);
  expect(index.querySelector('[data-docs-intro]')?.textContent).toBe('incipio is a place to create and trade coins on the Paxeer network.');
  expect(Array.from(index.querySelectorAll('a')).find(link => link.getAttribute('href') === '/')?.textContent).toBe('Back to incipio');
  for (const { label, summary } of DOC_LINKS) expect(`${label} ${summary}`).not.toMatch(/sidiora/i);
});

test('documentsUseThePublishedLaunchpadAddress', () => {
  for (const { href, Page } of DOCUMENTS) {
    const text = readText(render(<Page />).querySelector('article.prose-legal')!);
    if (href === '/docs/terms') {
      expect(text).toContain('(e.g., the launchpad.paxeer.app web app and the launchpad.paxeer.app mobile app)');
      expect(text).toContain('the launchpad.paxeer.app web domain');
      expect(text).toContain('https://launchpad.paxeer.app/docs/privacy.');
      expect(text).toContain('official incipio website at launchpad.paxeer.app.');
    }
    if (href === '/docs/trademark-guidelines') {
      expect(text).toContain('Integrated with launchpad.paxeer.app');
      expect(text).toContain('built on launchpad.paxeer.app');
    }

    const otherText = href === '/docs/trademark-guidelines' ? text.replace(WORD_MARKS, '') : text;
    expect(otherText, href).not.toMatch(/sidiora\.fun/i);
  }
});
