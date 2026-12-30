'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePoolChat, type ReportOutcome, type ReportRetry } from '@/hooks/chat/use-chat';
import type { PoolMessage, ReportReason } from '@/core/clients/chat-api';
import { MessagesSquare } from 'lucide-react';
import { Avatar, Button, EmptyState } from '@/ui/primitives';
import { relativeAge, shortAddress } from '@/utils/format';
import { cn } from '@/lib/utils';

interface PoolChatProps {
  poolAddress: string;
}

const reportReasons: ReadonlyArray<readonly [ReportReason, string]> = [
  ['scam_or_phishing', 'Scam or phishing link'],
  ['abuse_or_threats', 'Abuse or threats'],
  ['sexual_or_child_danger', 'Sexual content or a child in danger'],
  ['other', 'Something else'],
];
const reportNotices: Record<Extract<ReportOutcome, string>, string> = {
  failed: 'Your report was not sent, try again',
  unconfirmed: 'Report not confirmed. Try again.',
  limited: 'Your report was not sent, try again later',
};

type ReportEntry = {
  target: ReportRetry;
  outcome: ReportOutcome;
  retryable: boolean;
  sending: boolean;
  expires: number;
};

function ReportChoices({ sequence, inline = false, sending, sendReport, closeReport }: {
  sequence: string;
  inline?: boolean;
  sending: boolean;
  sendReport: (reason: ReportReason) => Promise<void>;
  closeReport: () => void;
}) {
  return (
    <div role="group" data-report-sequence={sequence} aria-label="Why are you reporting this message?" aria-busy={sending} onKeyDown={event => { if (event.key === 'Escape') closeReport(); }} className="mt-1 flex flex-col items-start gap-1 rounded-sm bg-surface-3 p-1.5">
      {inline && <div className="text-xs text-text-muted">Message #{sequence}</div>}
      {reportReasons.map(([reason, label], index) => (
        <button key={reason} type="button" autoFocus={inline && index === 0} aria-disabled={sending} onClick={() => { void sendReport(reason); }} className="min-h-control-height-sm w-full rounded-xs px-2 text-left text-xs text-text hover:bg-surface-hover aria-disabled:text-text-disabled">{label}</button>
      ))}
      <button type="button" aria-disabled={sending} onClick={closeReport} className="min-h-control-height-sm w-full rounded-xs px-2 text-left text-xs text-text-faint hover:bg-surface-hover aria-disabled:text-text-disabled">Cancel</button>
    </div>
  );
}

function ChatMessage({ msg, onReply, replyTarget, onRetry, onRevise, onReport, onCancelReport, wallet }: {
  msg: PoolMessage;
  onReply: (msg: PoolMessage) => void;
  replyTarget?: PoolMessage;
  onRetry: (id: string) => void;
  onRevise: (message: PoolMessage, content: string, remove?: boolean) => Promise<boolean>;
  onReport: (message: PoolMessage, reason: ReportReason) => Promise<void>;
  onCancelReport: (id: string) => void;
  wallet?: string;
}) {
  const [reporting, setReporting] = useState<'closed' | 'open' | 'sending'>('closed');
  const reportButton = useRef<HTMLButtonElement>(null);
  const closeReport = () => { if (reporting === 'open') { setReporting('closed'); onCancelReport(msg.id); reportButton.current?.focus(); } };
  const sendReport = async (reason: ReportReason) => {
    if (reporting !== 'open') return;
    setReporting('sending');
    await onReport(msg, reason);
    setReporting(value => value === 'sending' ? 'open' : value);
  };
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(msg.content);
  useEffect(() => { setEditing(false); setDraft(''); setReporting('closed'); }, [wallet]);
  const failed = msg.sendState === 'rejected' || msg.sendState === 'uncertain';
  const own = wallet?.toLowerCase() === msg.sender.toLowerCase();
  return (
    <div role="article" data-message-id={msg.id} className="group flex gap-2.5 rounded-sm px-3 py-2 transition-colors hover:bg-surface-hover">
      <Avatar src={null} name={shortAddress(msg.sender)} size="sm" decorative className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <Link prefetch={false} href={`/profile/${msg.sender}`} className="font-mono text-xs font-bold text-accent hover:underline">{shortAddress(msg.sender)}</Link>
          <time dateTime={new Date(msg.createdAt * 1000).toISOString()} className="text-2xs text-text-faint">{relativeAge(msg.createdAt)}</time>
          <button type="button" onClick={() => onReply(msg)} className="ml-auto text-2xs text-text-faint opacity-0 transition-opacity hover:text-text focus-visible:opacity-100 group-hover:opacity-100">Reply</button>
          {!own && !msg.deleted && msg.sequence !== '0' && <button ref={reportButton} type="button" aria-expanded={reporting !== 'closed'} disabled={reporting === 'sending'} onClick={() => reporting === 'closed' ? setReporting('open') : closeReport()} className="min-h-[24px] px-1 py-1 text-2xs text-text-faint transition-colors hover:text-danger">Report</button>}
        </div>
        {msg.replyToId && replyTarget && !replyTarget.deleted && (
          <div className="mt-0.5 truncate rounded-xs bg-surface-2 px-2 py-0.5 text-2xs text-text-faint">Replying to {shortAddress(replyTarget.sender, 3, 3)}: {replyTarget.content.slice(0, 60)}</div>
        )}
        <p className={cn('mt-0.5 break-words text-sm', msg.sendState === 'submitting' ? 'italic text-text-faint' : failed ? 'text-danger' : 'text-text')}>{msg.deleted ? 'Message removed' : msg.content}</p>
        {editing && <div className="mt-1 flex flex-col gap-1.5">
          <label className="sr-only" htmlFor={`pool-edit-${msg.id}`}>Edit message</label>
          <textarea id={`pool-edit-${msg.id}`} value={draft} maxLength={500} onChange={event => setDraft(event.target.value)} className="min-h-16 w-full rounded-sm bg-surface-2 px-3 py-2 text-sm text-text" />
          <div className="flex gap-2"><Button size="sm" variant="primary" onClick={async () => { if (await onRevise(msg, draft)) setEditing(false); }}>Save edit</Button><Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel edit</Button></div>
        </div>}
        {!msg.deleted && msg.sequence !== '0' && own && <div className="mt-1 flex gap-2">
          {Date.now() / 1000 - msg.createdAt <= 900 && <button type="button" onClick={() => { setDraft(msg.content); setEditing(true); }} className="text-2xs text-text-faint hover:text-text">Edit</button>}
          <button type="button" onClick={() => onRevise(msg, '', true)} className="text-2xs text-text-faint hover:text-danger">Remove message</button>
        </div>}
        {reporting !== 'closed' && !own && !msg.deleted && <ReportChoices inline sequence={msg.sequence} sending={reporting === 'sending'} sendReport={sendReport} closeReport={closeReport} />}
        {failed && <button type="button" onClick={() => onRetry(msg.clientMessageId!)} className="mt-0.5 text-2xs text-danger hover:underline">Retry</button>}
        {msg.sendState === 'submitting' && <span className="text-2xs text-text-faint">Sending...</span>}
      </div>
    </div>
  );
}

export default function PoolChat({ poolAddress }: PoolChatProps) {
  const { sessionEpoch, retryHistory, connectChat, cancelMarkRead, messages, loading, error, retryMessage, reviseMessage, reportMessage, markRead, sendMessage, replyTo, setReplyTo, isAuthenticated, isConnected, wallet } = usePoolChat(poolAddress);
  const [input, setInput] = useState('');
  const [historyOffset, setHistoryOffset] = useState(0);
  const [reports, setReports] = useState<ReadonlyMap<string, ReportEntry>>(() => new Map());
  const draftWallet = useRef(wallet);
  const draftScope = useRef(sessionEpoch);
  useEffect(() => { setInput(''); setHistoryOffset(0); setReports(new Map()); draftWallet.current = wallet; draftScope.current = sessionEpoch; }, [poolAddress, isConnected, wallet, sessionEpoch]);
  const visible = messages.slice(Math.max(0, messages.length - 200 - historyOffset), Math.max(0, messages.length - historyOffset));
  const through = visible.reduce((highest, message) => message.sender.toLowerCase() !== wallet?.toLowerCase() && !message.deleted && BigInt(message.sequence) > BigInt(highest) ? message.sequence : highest, '0');
  useEffect(() => {
    const update = () => { cancelMarkRead(); if (document.visibilityState === 'visible' && through !== '0') markRead(through); };
    update(); document.addEventListener('visibilitychange', update);
    return () => { document.removeEventListener('visibilitychange', update); cancelMarkRead(); };
  }, [through, historyOffset, markRead, cancelMarkRead]);
  const bottomRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [autoScroll, setAutoScroll] = useState(true);

  useEffect(() => {
    if (autoScroll && bottomRef.current) bottomRef.current.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, autoScroll]);

  const handleScroll = () => {
    const el = containerRef.current;
    if (!el) return;
    setAutoScroll(el.scrollHeight - el.scrollTop - el.clientHeight < 60);
  };

  const handleSend = async () => {
    if (!input.trim()) return;
    const msg = input;
    if (await sendMessage(msg)) setInput(value => value === msg ? '' : value);
  };

  // A second report must never erase the only retry for a message hidden by history.
  useEffect(() => {
    let next = Infinity;
    for (const entry of reports.values()) next = Math.min(next, entry.expires);
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => {
      const now = Date.now();
      setReports(current => new Map([...current].filter(([, entry]) => entry.expires > now)));
    }, Math.max(0, next - Date.now()));
    return () => clearTimeout(timer);
  }, [reports]);
  const cancelRetry = (id: string) => {
    setReports(current => {
      if (!current.get(id)?.retryable || current.get(id)?.sending) return current;
      const next = new Map(current);
      next.delete(id);
      return next;
    });
  };
  const handleReport = async (message: PoolMessage | ReportRetry, reason: ReportReason) => {
    const { id, sequence } = message;
    const prior = reports.get(id);
    if (prior?.sending) return;
    if (prior) setReports(current => new Map(current).set(id, { ...prior, sending: true, expires: Infinity }));
    const result = await reportMessage(message, reason);
    if (!result) {
      if (prior) setReports(current => current.get(id)?.sending ? new Map(current).set(id, prior) : current);
      return;
    }
    const outcome = prior?.retryable && typeof result === 'string' ? 'unconfirmed' : result;
    const retryable = outcome === 'unconfirmed';
    const entry: ReportEntry = {
      target: { id, sequence, sessionEpoch, wallet, poolAddress }, outcome, retryable,
      sending: false, expires: retryable ? Infinity : Date.now() + 5000,
    };
    setReports(current => new Map(current).set(id, entry));
    const focus = document.activeElement;
    if (typeof outcome === 'object' && (focus === document.body ||
        focus?.closest('[data-report-sequence]')?.getAttribute('data-report-sequence') === sequence)) {
      containerRef.current?.focus({ preventScroll: true });
    }
  };
  const notices = [...reports.values()].filter(({ target }) => target.sessionEpoch === sessionEpoch &&
    target.wallet === wallet && target.poolAddress === poolAddress && isConnected);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void handleSend(); }
  };

  const msgMap = new Map(messages.map(m => [m.id, m]));
  const status = error || (isConnected && !isAuthenticated ? "Chat is reconnecting. You can send once it's back" : '');

  return (
    <div className="flex flex-col overflow-hidden rounded-md bg-surface-2">
      <div role="status" aria-live="polite" className={cn('px-3 text-xs text-warning', status ? 'py-2' : 'sr-only')}>{status}</div>
      <div aria-live="polite" className="max-h-64 overflow-y-auto">
        {notices.map(({ target, outcome, retryable, sending }) => {
          const detached = retryable && !visible.some(row => row.id === target.id && !row.deleted);
          const label = typeof outcome === 'object' && reportReasons.find(([reason]) => reason === outcome.category)?.[1];
          return (
            <section key={target.id} aria-label={`Report for message ${target.sequence}`} className="px-3 py-2 text-xs">
              <div className="text-text-muted">Message #{target.sequence}</div>
              <div role="status" className={label ? 'text-text-muted' : 'text-danger'}>
                {!sending && (typeof outcome === 'string' ? reportNotices[outcome] : `Reported. Thank you. ${label}`)}
              </div>
              {detached && <ReportChoices sequence={target.sequence} sending={sending} sendReport={reason => handleReport(target, reason)}
                closeReport={() => { if (!sending) { cancelRetry(target.id); containerRef.current?.focus({ preventScroll: true }); } }} />}
            </section>
          );
        })}
      </div>
      <div ref={containerRef} role="log" aria-label="Coin chat" tabIndex={0} onScroll={handleScroll} className="sl-chat-log overflow-y-auto p-1" style={{ maxHeight: 'var(--sl-chat-max-height)' }}>
        {loading ? (
          <div role="status" aria-busy="true" className="p-6 text-center text-xs text-text-faint">Loading messages...</div>
        ) : error ? (
          <div role="alert" className="p-6 text-center text-sm text-text-muted">Chat can&apos;t load right now. Try again in a moment.<Button size="sm" variant="ghost" onClick={() => { retryHistory(); void connectChat(); }}>Try again</Button></div>
        ) : messages.length === 0 ? (
          <EmptyState icon={MessagesSquare} title="No messages yet" body="Start the conversation about this coin." className="p-6" />
        ) : (
          <>
            {messages.length > 200 + historyOffset && <Button size="sm" variant="ghost" fullWidth onClick={() => setHistoryOffset(value => value + 200)}>Earlier messages</Button>}
            {visible.map(msg => (
              <ChatMessage key={msg.id} msg={msg} onReply={setReplyTo} onRetry={retryMessage} onRevise={reviseMessage} onReport={handleReport} onCancelReport={cancelRetry} wallet={wallet} replyTarget={msg.replyToId ? msgMap.get(msg.replyToId) : undefined} />
            ))}
            {historyOffset > 0 && <Button size="sm" variant="ghost" fullWidth onClick={() => setHistoryOffset(value => Math.max(0, value - 200))}>Later messages</Button>}
            <div ref={bottomRef} />
          </>
        )}
      </div>

      {replyTo && (
        <div className="flex items-center gap-2 bg-surface-3 px-3 py-1.5">
          <span className="min-w-0 flex-1 truncate text-xs text-text-muted">Replying to {shortAddress(replyTo.sender, 3, 3)}: {replyTo.content.slice(0, 50)}</span>
          <button type="button" onClick={() => setReplyTo(null)} className="text-xs text-text-faint transition-colors hover:text-danger">Cancel</button>
        </div>
      )}

      <div className="flex items-center gap-2 bg-surface-3 p-3">
        {isConnected ? (
          <>
            <label htmlFor={`pool-chat-input-${poolAddress.toLowerCase()}`} className="sr-only">Message</label>
            <input
              id={`pool-chat-input-${poolAddress.toLowerCase()}`}
              type="text"
              value={draftWallet.current === wallet && draftScope.current === sessionEpoch ? input : ''}
              onChange={e => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={isAuthenticated ? 'Add a comment' : 'Sign in to start chatting'}
              disabled={!isAuthenticated}
              maxLength={500}
              className="h-control-height-md min-w-0 flex-1 rounded-sm bg-surface-1 px-3 text-sm text-text transition-colors placeholder:text-text-faint disabled:text-text-disabled"
            />
            <Button variant="primary" size="md" onClick={() => { void handleSend(); }} disabled={!isAuthenticated || !input.trim()}>Send</Button>
          </>
        ) : (
          <p className="flex-1 py-2 text-center text-xs text-text-faint">Connect a wallet to chat</p>
        )}
      </div>
    </div>
  );
}
