'use client';

import { useEffect, useState } from 'react';
import { Link2 } from 'lucide-react';
import { DisclosureRow, FormField } from '@/ui/primitives';

export interface SocialSlots {
  x: string;
  telegram: string;
  website: string;
  others: string[];
}

export type SocialSlot = 'x' | 'telegram' | 'website' | 'other';

const X_HOSTS = new Set(['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com']);
const TELEGRAM_HOSTS = new Set(['t.me', 'www.t.me', 'telegram.me', 'www.telegram.me']);

const LINK_SHAPE = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)/i;
const HOST_LABEL = /^[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?$/u;

/** Host of a link read from its text, so every engine gives the same answer. */
function hostOf(value: string): string | null {
  const match = LINK_SHAPE.exec(value.trim());
  if (!match) return null;
  const authority = match[2];
  if (authority.includes('@')) return null;
  const host = authority.replace(/:\d*$/, '').toLowerCase();
  const labels = host.split('.');
  if (labels.length < 2 || !labels.every(label => HOST_LABEL.test(label))) return null;
  return host;
}

export function slotsFromLinks(links: readonly string[]): SocialSlots {
  const slots: SocialSlots = { x: '', telegram: '', website: '', others: [] };
  for (const link of links) {
    const host = hostOf(link);
    if (host && X_HOSTS.has(host) && !slots.x) slots.x = link;
    else if (host && TELEGRAM_HOSTS.has(host) && !slots.telegram) slots.telegram = link;
    else if (!slots.website) slots.website = link;
    else slots.others.push(link);
  }
  return slots;
}

export function linksFromSlots(slots: SocialSlots): string[] {
  return [slots.x, slots.telegram, slots.website, ...slots.others].map(value => value.trim()).filter(Boolean);
}

/**
 * Mirrors the draft validator's link rule so each field can explain its own problem.
 * Spaces and the host are checked on the text itself before the link is parsed, so
 * every engine refuses the same links.
 */
export function linkProblem(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/[\p{Cc}\p{Cf}]/u.test(trimmed)) return "This link has characters that aren't allowed";
  if (trimmed.length > 2048) return 'This link is too long';
  if (/\s/u.test(trimmed)) return 'Remove the spaces from this link';
  const shape = LINK_SHAPE.exec(trimmed);
  if (!shape) return 'Enter a full link starting with https://';
  if (shape[1].toLowerCase() !== 'https') return 'Link must start with https://';
  if (shape[2].includes('@')) return 'Remove the username and password from this link';
  if (!hostOf(trimmed)) return 'Enter a full link with a site name, like https://yourcoin.com';
  try {
    new URL(trimmed);
    return null;
  } catch {
    return 'Enter a full link starting with https://';
  }
}

/** The X and Telegram slots also want their own site; other slots take any https link. */
export function slotLinkProblem(slot: SocialSlot, value: string): string | null {
  const problem = linkProblem(value);
  if (problem || !value.trim()) return problem;
  const host = hostOf(value);
  if (slot === 'x' && !(host && X_HOSTS.has(host))) return 'Enter an X link on x.com or twitter.com';
  if (slot === 'telegram' && !(host && TELEGRAM_HOSTS.has(host))) return 'Enter a Telegram link on t.me or telegram.me';
  return null;
}

function slotProblems(slots: SocialSlots): Array<string | null> {
  return [
    slotLinkProblem('x', slots.x),
    slotLinkProblem('telegram', slots.telegram),
    slotLinkProblem('website', slots.website),
    ...slots.others.map(link => slotLinkProblem('other', link)),
  ];
}

export interface SocialLinksDisclosureProps {
  links: string[];
  onChange: (links: string[], accepted: string[]) => void;
  disabled?: boolean;
  error?: string | null;
  defaultOpen?: boolean;
}

export function SocialLinksDisclosure({ links, onChange, disabled = false, error = null, defaultOpen = false }: SocialLinksDisclosureProps) {
  const [slots, setSlots] = useState<SocialSlots>(() => slotsFromLinks(links));

  useEffect(() => {
    setSlots(current => (JSON.stringify(linksFromSlots(current)) === JSON.stringify(links) ? current : slotsFromLinks(links)));
  }, [links]);

  function update(patch: Partial<SocialSlots>) {
    const next = { ...slots, ...patch };
    setSlots(next);
    const problems = slotProblems(next);
    const accepted = [next.x, next.telegram, next.website, ...next.others]
      .map(value => value.trim())
      .filter((value, index) => value && !problems[index]);
    onChange(linksFromSlots(next), accepted);
  }

  const count = linksFromSlots(slots).length;
  const extras = [...slots.others];
  if (count < 5 && extras.length < 2 && extras.every(value => value.trim()) && count >= 3) extras.push('');
  const problem = error || slotProblems(slots).find(Boolean) || null;
  const [open, setOpen] = useState(defaultOpen || Boolean(problem));
  // A link a field refuses opens the row, so the message is never folded away.
  useEffect(() => { if (problem) setOpen(true); }, [problem]);
  return (
    <DisclosureRow
      id="create-social-links"
      label="Add social links"
      icon={Link2}
      optional
      open={open}
      onToggle={setOpen}
      trailing={count > 0 ? <span className="shrink-0 text-sm font-semibold tabular-nums text-text-muted">{count} added</span> : null}
      className="min-w-0 [&>summary]:text-start [&>summary]:text-base [&>summary]:min-h-control-height-md [&>summary]:flex-nowrap [&>summary]:px-0 [&>summary]:py-1 [&>summary>span]:basis-auto [&>summary]:text-text-muted"
    >
      {problem ? <p role="alert" className="mb-3 text-xs text-danger">{problem}</p> : null}
      <div className="flex flex-col gap-4">
        <FormField
          id="create-link-x"
          label="X"
          optional
          surface="surface-2"
          error={slotLinkProblem('x', slots.x)}
          helper="https://x.com/yourcoin"
          inputProps={{ value: slots.x, disabled, inputMode: 'url', dir: 'ltr', autoComplete: 'off', spellCheck: false, placeholder: 'https://x.com/', onChange: event => update({ x: event.target.value }) }}
        />
        <FormField
          id="create-link-telegram"
          label="Telegram"
          optional
          surface="surface-2"
          error={slotLinkProblem('telegram', slots.telegram)}
          helper="https://t.me/yourgroup"
          inputProps={{ value: slots.telegram, disabled, inputMode: 'url', dir: 'ltr', autoComplete: 'off', spellCheck: false, placeholder: 'https://t.me/', onChange: event => update({ telegram: event.target.value }) }}
        />
        <FormField
          id="create-link-website"
          label="Website"
          optional
          surface="surface-2"
          error={slotLinkProblem('website', slots.website)}
          helper="https://yourcoin.com"
          inputProps={{ value: slots.website, disabled, inputMode: 'url', dir: 'ltr', autoComplete: 'off', spellCheck: false, placeholder: 'https://', onChange: event => update({ website: event.target.value }) }}
        />
        {extras.map((link, index) => (
          <FormField
            key={`other-${index}`}
            id={`create-link-other-${index}`}
            label={`Link ${index + 4}`}
            optional
            surface="surface-2"
            error={slotLinkProblem('other', link)}
            inputProps={{ value: link, disabled, inputMode: 'url', dir: 'ltr', autoComplete: 'off', spellCheck: false, onChange: event => update({ others: extras.map((value, i) => (i === index ? event.target.value : value)) }) }}
          />
        ))}
        <p className="text-xs text-text-faint">Add up to 5 links. You can edit them later.</p>
      </div>
    </DisclosureRow>
  );
}
