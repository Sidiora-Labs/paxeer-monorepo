// @vitest-environment jsdom
import React from 'react';
import { renderToString } from 'react-dom/server';
import { expect, test } from 'vitest';
import { AgentsAccess, type AgentsAccessState } from './agents-page';
import * as workspace from './agents-workspace';
import { AgentEnrollment } from './agent-forms';
import type { AgentRow } from './agents-domain';

const host = (markup: string) => { const node = document.createElement('div'); node.innerHTML = markup; return node; };
const classes = (node: Element | null | undefined) => (node?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
const noop = () => undefined;
/** The hairline edge of a card: an inset line of the edge width, since borders belong to controls here. */
const HAIRLINE = 'shadow-[inset_0_0_0_var(--sl-edge-width)_var(--sl-surface-3)]';

const row = (frozen: boolean): AgentRow => ({
  summary: { did: 'did:matrix:helper:0123456789abcdef', label: 'helper' },
  detail: { is_frozen: frozen, wallet: { address: '0x2222222222222222222222222222222222222222' }, policy: { mode: 'read_only' } },
  balances: null,
  balanceError: null,
} as unknown as AgentRow);

function agentsHeadingIs20pxWithA14pxSubLine() {
  const root = host(renderToString(<AgentsAccess state="signed-out" onSignIn={noop} onRetry={noop} />));
  const heading = root.querySelector('h1')!;
  expect(heading.textContent).toBe('Agents');
  expect(classes(heading)).toEqual(expect.arrayContaining(['text-lg', 'font-semibold']));
  expect(classes(heading)).not.toContain('font-bold');
  const sub = heading.nextElementSibling!;
  expect(classes(sub)).toEqual(expect.arrayContaining(['text-base', 'text-text-muted']));
}
test(agentsHeadingIs20pxWithA14pxSubLine.name, agentsHeadingIs20pxWithA14pxSubLine);

function agentsNoticesSitInHairlineCardsWithAnAccentAction() {
  const states: AgentsAccessState[] = ['unconfigured', 'signed-out', 'external-wallet', 'wallet-error'];
  for (const state of states) {
    const root = host(renderToString(<AgentsAccess state={state} onSignIn={noop} onRetry={noop} />));
    const card = root.querySelector('[data-agents-notice]')!;
    expect(card, state).not.toBeNull();
    expect(classes(card)).toEqual(expect.arrayContaining(['rounded-sm', 'bg-surface-1', HAIRLINE]));
    expect(classes(card)).not.toContain('shadow-pop');
    const action = card.querySelector('button');
    if (state === 'unconfigured') { expect(action).toBeNull(); continue; }
    expect(classes(action)).toEqual(expect.arrayContaining(['bg-accent', 'text-on-accent', 'h-10', 'rounded-sm']));
    expect(classes(action)).not.toContain('bg-surface-inverse');
  }
}
test(agentsNoticesSitInHairlineCardsWithAnAccentAction.name, agentsNoticesSitInHairlineCardsWithAnAccentAction);

function agentCardHasAvatarNameLineAndStatusTag() {
  const Card = (workspace as unknown as Record<string, React.ComponentType<Record<string, unknown>>>).AgentCard;
  expect(Card, 'AgentCard is exported').toBeTypeOf('function');
  for (const frozen of [false, true]) {
    const root = host(renderToString(<Card row={row(frozen)} selected={!frozen} busy={false} onSelect={noop} />));
    const card = root.querySelector('button[aria-pressed]')!;
    expect(card.getAttribute('aria-pressed')).toBe(String(!frozen));
    expect(classes(card)).toEqual(expect.arrayContaining(['border', 'border-transparent', 'rounded-sm', 'min-h-list-row']));
    expect(classes(card).some(name => name.startsWith('shadow-[inset_0_0_0_var(--sl-edge-width)'))).toBe(true);
    expect(classes(card).some(name => name.startsWith('focus-visible:outline'))).toBe(false);
    expect(classes(card.querySelector('[data-agent-avatar]'))).toContain('size-9');
    expect(classes(card.querySelector('[data-agent-name]'))).toEqual(expect.arrayContaining(['text-base', 'font-semibold']));
    expect(card.querySelector('[data-agent-name]')?.textContent).toBe('helper');
    expect(classes(card.querySelector('[data-agent-line]'))).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
    expect(card.querySelector('[data-agent-status]')?.textContent).toBe(frozen ? 'Frozen' : 'Active');
    expect(card.textContent).toContain('read only');
    expect(card.textContent).toContain('0x2222222222222222222222222222222222222222');
  }
}
test(agentCardHasAvatarNameLineAndStatusTag.name, agentCardHasAvatarNameLineAndStatusTag);

function createAgentWaitsInTheAccent() {
  const root = host(renderToString(<AgentEnrollment ownerId="owner" busy={false} hasKey={false} onCreate={noop} onClaim={noop} />));
  const create = Array.from(root.querySelectorAll('button')).find(button => button.textContent === 'Create agent')!;
  expect(create.hasAttribute('disabled')).toBe(true);
  expect(classes(create)).toEqual(expect.arrayContaining(['bg-accent', 'text-on-accent', 'h-10', 'disabled:bg-accent', 'disabled:text-on-accent', 'disabled:opacity-60']));
  expect(classes(create)).not.toContain('disabled:bg-accent-soft-strong');
  for (const title of ['agent-create-title', 'agent-claim-title']) {
    expect(classes(root.querySelector(`#${title}`))).toEqual(expect.arrayContaining(['text-base', 'font-semibold']));
  }
}
test(createAgentWaitsInTheAccent.name, createAgentWaitsInTheAccent);
