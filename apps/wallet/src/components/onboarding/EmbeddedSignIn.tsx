'use client';

import {
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
  type ClipboardEvent,
} from 'react';
import { AlertCircle, LogIn } from 'lucide-react';
import { BsApple, BsDiscord, BsGithub, BsGoogle, BsTwitterX } from 'react-icons/bs';
import { OrDivider } from '@/components/ui/controls';
import { IconDisc } from '@/components/ui/identity';
import { Spinner } from '@/components/ui/feedback';
import { TYPE } from '@/components/ui/kit-styles';
import { Button, ButtonPair, TextField } from '@/components/ui/primitives';
import { ListGroup, ListRow } from '@/components/ui/rows';
import { cn } from '@/lib/cn';
import { useInterface } from '@/theme/interface';
import type { IdentityProvider } from '@/wallet/identity';
import { isSignInMethodEnabled } from '@/wallet/sign-in-methods';
import { useWallet } from '@/wallet/WalletProvider';
import { FrameContext, ShellCoreContext, ShellChromeContext } from '@/widgets/shell/context';
import { rememberSignInReturn } from '@/app/auth/return-address';
import {
  emailCodeLength,
  normalizeEmailCode,
  RESEND_SECONDS,
  resendSeconds,
  signInDraftRepository,
  signInFailure,
} from './sign-in-state';
import {
  useResendCountdown,
  useSignInCompletion,
  useSocialReturn,
  type SignInPending,
} from './use-sign-in-feedback';
import { holdSetup } from '@/widgets/walletSetup/hold';
import { useFirstRunHold } from './first-run-hold';
import { FRAME_BODY, FRAME_TITLE, OnboardingFrame } from './OnboardingFrame';
import { useOnboardingCopy } from './onboarding-copy';

const SOCIAL_PROVIDERS = (
  [
    { id: 'google', Icon: BsGoogle },
    { id: 'discord', Icon: BsDiscord },
    { id: 'github', Icon: BsGithub },
    { id: 'apple', Icon: BsApple },
    { id: 'twitter', Icon: BsTwitterX },
  ] satisfies Array<{
    id: IdentityProvider;
    Icon: ComponentType<{ className?: string }>;
  }>
).filter(({ id }) => isSignInMethodEnabled(id));

const EMAIL_PATTERN = /^\S+@\S+\.\S+$/;
const CODE_PATTERN = /^\d{6,10}$/;
const ERROR_ID = 'signin-error';
/** The line under a disabled main button that says what it waits for. */
const NEED_ID = 'signin-needed';
/** Danger stroke on the field box of the text field inside (the error line itself is drawn below as `#signin-error`). */
const FIELD_IN_ERROR =
  '[&_[data-ui=text-field]>div]:shadow-[inset_0_0_0_1.5px_var(--color-status-danger)]';

type SignInError =
  | 'invalidEmail'
  | 'invalidCode'
  | 'codeExpired'
  | 'tooManyRequests'
  | 'codeRejected'
  | 'signInFailed';

function errorKey(cause: unknown): SignInError {
  const kind = signInFailure(typeof cause === 'string' ? new Error(cause) : cause);
  return kind === 'expired'
    ? 'codeExpired'
    : kind === 'limited'
      ? 'tooManyRequests'
      : kind === 'wrong'
        ? 'codeRejected'
        : 'signInFailed';
}

interface EmbeddedSignInProps {
  onBack: () => void;
  onDone?: () => void;
  presentation?: 'page' | 'inline';
  codeLength?: 6 | 7 | 8 | 9 | 10;
  /** Controlled code step (the onboarding host keeps it as a history entry); uncontrolled when absent. */
  codeStep?: boolean;
  /** Called after a code was sent: the host pushes the code step. */
  onCodeSent?: () => void;
  /** "Use a different email": the host replaces the code step by the email step. */
  onDifferentEmail?: () => void;
}

function submitsOnEnter(event: KeyboardEvent<HTMLInputElement>): boolean {
  return event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229;
}

function ErrorLine({ children }: { children: string }) {
  return (
    <p
      id={ERROR_ID}
      role="alert"
      className="mt-2 flex items-start gap-1.5 px-1 text-footnote text-pax-danger"
    >
      <AlertCircle aria-hidden="true" className="mt-px size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/** One sign-in choice of the row group: 56 high, provider glyph, label, chevron (a spinner while it runs). */
/** A sign-in provider row: the kit row at 56 on the phone and 60 in the desktop card, named by its provider. */
function ProviderRow({
  label,
  text,
  Icon,
  loading,
  disabled,
  onClick,
}: {
  label: string;
  text: string;
  Icon: ComponentType<{ className?: string }>;
  loading: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  const desktop = useInterface() === 'desktop';
  return (
    <ListRow
      kind="nav"
      size={desktop ? 60 : 56}
      label={label}
      title={text}
      icon={<Icon />}
      loading={loading}
      disabled={disabled && !loading}
      onClick={onClick}
      // In the desktop card the group sits on the card colour, so its rows take the control fill.
      className="desktop:bg-pax-control"
    />
  );
}

/** Managed-custody sign-in: provider buttons and the emailed code (email step, code step). */
export function EmbeddedSignIn({
  onBack,
  onDone,
  presentation,
  codeLength,
  codeStep,
  onCodeSent,
  onDifferentEmail,
}: EmbeddedSignInProps) {
  const shell = useContext(ShellCoreContext);
  const frame = useContext(FrameContext);
  const chrome = useContext(ShellChromeContext);
  const backRef = useRef(onBack);
  backRef.current = onBack;
  const inline = presentation === 'inline' || (presentation === undefined && shell !== null);
  const wallet = useWallet();
  const copy = useOnboardingCopy();
  const [email, setEmail] = useState(() => signInDraftRepository.read()?.email ?? '');
  const [code, setCode] = useState('');
  const [ownCodeSent, setOwnCodeSent] = useState(false);
  const [localError, setLocalError] = useState<SignInError | null>(null);
  const [pending, setPending] = useState<SignInPending>(null);
  const [resent, setResent] = useState(false);
  const autoSubmitted = useRef('');
  const request = useRef(false);
  const resendRef = useRef<HTMLDivElement>(null);
  const [resendAt, setResendAt] = useState(() => signInDraftRepository.read()?.resendAt ?? 0);
  const remaining = useResendCountdown(resendAt);
  useSocialReturn(setPending);
  const expectedLength = codeLength ?? emailCodeLength(process.env.NEXT_PUBLIC_EMAIL_CODE_LENGTH);
  const finish = useSignInCompletion(copy.signedIn, onDone);

  const codeSent = codeStep ?? ownCodeSent;
  const busy = Boolean(wallet.busy) || pending !== null;
  const shownError = localError ?? (wallet.error ? errorKey(wallet.error) : null);
  const anyError = shownError ? copy[shownError] : '';
  const emailValid = EMAIL_PATTERN.test(email.trim());
  const codeValid = CODE_PATTERN.test(code.trim());
  const emailEnabled = isSignInMethodEnabled('email');
  const Heading = inline ? 'h2' : 'h1';
  // Typed text and a request on its way hold the first-run frame (no reload under the person's hands).
  useFirstRunHold('sign-in', Boolean(email.trim() || code.trim()) || pending !== null);

  useEffect(() => {
    if (inline && wallet.status === 'ready' && wallet.mode === 'embedded') finish();
  }, [inline, wallet.status, wallet.mode, finish]);

  useEffect(() => {
    if (!inline || !shell || !frame) return;
    shell.setHeaderFor(frame.id, {
      variant: 'sheet-pushed',
      title: copy.signInEmail,
      onBack: () => backRef.current(),
    });
  }, [
    inline,
    shell?.setHeaderFor,
    frame?.id,
    copy.signInEmail,
    chrome?.headers[frame?.id ?? '']?.title,
  ]);

  useEffect(() => (inline ? holdSetup('shell') : undefined), [inline]);

  useEffect(() => {
    if (!inline || !shell || !frame) return;
    return () => shell.setHeaderFor(frame.id, null);
  }, [inline, shell?.setHeaderFor, frame?.id]);

  const shellHold = shell?.hold;
  useEffect(
    () =>
      inline && shellHold && (Boolean(email || code) || pending !== null)
        ? shellHold('sign-in')
        : undefined,
    [inline, shellHold, email, code, pending]
  );

  const sent = () => {
    const deadline = Date.now() + RESEND_SECONDS * 1000;
    signInDraftRepository.write({ email: email.trim(), resendAt: deadline });
    setResendAt(deadline);
  };

  const handleSendCode = async () => {
    if (request.current || busy) return;
    setLocalError(null);
    if (!emailValid) {
      setLocalError('invalidEmail');
      return;
    }
    request.current = true;
    setPending('send');
    try {
      rememberSignInReturn();
      await wallet.sendEmailCode(email.trim());
      sent();
      if (onCodeSent) onCodeSent();
      else setOwnCodeSent(true);
    } catch (err) {
      setLocalError(errorKey(err));
    } finally {
      request.current = false;
      setPending(null);
    }
  };

  const handleVerify = async (value = code) => {
    if (request.current || busy) return;
    setLocalError(null);
    value = normalizeEmailCode(value);
    if (!CODE_PATTERN.test(value.trim())) {
      setLocalError('invalidCode');
      return;
    }
    request.current = true;
    setPending('verify');
    try {
      await wallet.verifyEmailCode(email.trim(), value.trim());
      if (inline || onDone) finish();
    } catch (cause) {
      setLocalError(signInFailure(cause) === 'failed' ? 'codeRejected' : errorKey(cause));
      if (signInFailure(cause) === 'expired') {
        setResendAt(0);

        signInDraftRepository.write({ email: email.trim(), resendAt: 0 });
        requestAnimationFrame(() =>
          resendRef.current?.querySelector<HTMLButtonElement>('button')?.focus()
        );
      }
    } finally {
      request.current = false;
      setPending(null);
    }
  };

  const handleOAuth = async (id: IdentityProvider) => {
    if (busy) return;
    setLocalError(null);
    setPending(id);
    try {
      rememberSignInReturn();
      await wallet.signInWithProvider(id);
    } catch (err) {
      setLocalError(errorKey(err));
      setPending(null);
    }
  };

  // The configured length auto-submits; longer codes also work with the button, Enter or paste.
  const changeCode = (value: string, pasted = false) => {
    const next = normalizeEmailCode(value);
    setCode(next);
    setResent(false);
    if (
      (next.length === (expectedLength ?? 6) ||
        (pasted && expectedLength === null && CODE_PATTERN.test(next))) &&
      next !== autoSubmitted.current &&
      pending === null
    ) {
      autoSubmitted.current = next;
      void handleVerify(next);
    }
  };

  // A new code to the same address, through the same call that sent the first one.
  const resend = async () => {
    if (busy || request.current || resendSeconds(resendAt) > 0) return;
    request.current = true;
    setLocalError(null);
    setResent(false);
    setPending('send');
    try {
      await wallet.sendEmailCode(email.trim());
      sent();
      setCode('');
      autoSubmitted.current = '';
      setResent(true);
    } catch (err) {
      setLocalError(errorKey(err));
    } finally {
      request.current = false;
      setPending(null);
    }
  };

  const differentEmail = () => {
    setLocalError(null);
    setEmail('');
    setCode('');
    setResendAt(0);
    signInDraftRepository.remove();
    if (onDifferentEmail) onDifferentEmail();
    else setOwnCodeSent(false);
  };

  const back = () => {
    setLocalError(null);
    if (codeSent && codeStep === undefined) setOwnCodeSent(false);
    else onBack();
  };

  backRef.current = back;

  if (codeSent) {
    return (
      <SignInFrame
        inline={inline}
        view="embedded-code"
        onBack={back}
        pinnedPad={codeValid || busy ? 132 : 164}
        // A disabled main button says what it waits for.
        pinnedFootnote={codeValid || busy ? undefined : <span id={NEED_ID}>{copy.needCode}</span>}
        pinned={
          <ButtonPair vertical>
            <Button
              size="block"
              aria-label={copy.verifyCode}
              loading={pending === 'verify'}
              disabled={!codeValid || busy}
              aria-describedby={codeValid || busy ? undefined : NEED_ID}
              onClick={() => void handleVerify()}
            >
              {copy.verifyCode}
            </Button>
            <Button variant="text" size="block" disabled={busy} onClick={differentEmail}>
              {copy.differentEmail}
            </Button>
          </ButtonPair>
        }
      >
        <Heading className={inline ? 'text-title font-semibold text-pax-strong' : FRAME_TITLE}>
          {copy.codeTitle}
        </Heading>
        <p className={FRAME_BODY}>
          {copy.codeBody}
          <span className="block truncate text-body font-semibold text-pax-primary">
            {email.trim()}
          </span>
        </p>
        <div className={cn('mt-6', anyError && FIELD_IN_ERROR)}>
          <TextField
            id="signin-code"
            label={copy.codeLabel}
            hideLabel
            variant="code"
            aria-label={copy.codeLabel}
            aria-invalid={Boolean(anyError)}
            aria-describedby={anyError ? ERROR_ID : undefined}
            name="code"
            autoCapitalize="none"
            spellCheck={false}
            autoFocus
            placeholder={'0'.repeat(expectedLength ?? 6)}
            value={code}
            readOnly={pending === 'verify'}
            onChange={(e) => changeCode(e.target.value)}
            onPaste={(e: ClipboardEvent<HTMLInputElement>) => {
              e.preventDefault();
              const input = e.currentTarget;
              const value =
                code.slice(0, input.selectionStart ?? 0) +
                e.clipboardData.getData('text') +
                code.slice(input.selectionEnd ?? code.length);
              changeCode(value, true);
            }}
            onKeyDown={(e) => {
              if (submitsOnEnter(e) && pending === null) void handleVerify();
            }}
          />
          {anyError && <ErrorLine>{anyError}</ErrorLine>}
          <div ref={resendRef} className="mt-3 flex flex-wrap items-center gap-x-3">
            <Button
              aria-label={
                remaining > 0
                  ? copy.resendWait.replace('{seconds}', String(remaining).padStart(2, '0'))
                  : copy.resendCode
              }
              variant="text"
              size="inline"
              disabled={busy || remaining > 0}
              loading={pending === 'send'}
              busyLabel={copy.sendingCode}
              onClick={() => void resend()}
              className="-mx-4 tabular-nums"
            >
              {remaining > 0
                ? copy.resendWait.replace('{seconds}', String(remaining).padStart(2, '0'))
                : copy.resendCode}
            </Button>
            {resent && (
              <span role="status" className="text-footnote text-pax-secondary">
                {copy.codeResent}
              </span>
            )}
          </div>
        </div>
      </SignInFrame>
    );
  }

  const nothingEnabled = SOCIAL_PROVIDERS.length === 0 && !emailEnabled;

  return (
    <SignInFrame
      inline={inline}
      view="embedded-signin"
      onBack={back}
      pinnedFootnote={
        emailEnabled && !emailValid && !busy && !nothingEnabled ? (
          <span id={NEED_ID}>{copy.needEmail}</span>
        ) : undefined
      }
      pinnedPad={emailEnabled && !emailValid && !busy ? 112 : undefined}
      pinned={
        emailEnabled ? (
          <Button
            size="block"
            aria-label={copy.sendCode}
            loading={pending === 'send'}
            disabled={!emailValid || busy}
            aria-describedby={!emailValid && !busy ? NEED_ID : undefined}
            onClick={() => void handleSendCode()}
          >
            {copy.sendCode}
          </Button>
        ) : undefined
      }
    >
      {!inline && <h1 className={FRAME_TITLE}>{copy.signInTitle}</h1>}
      <p className={FRAME_BODY}>{copy.signInBody}</p>

      {nothingEnabled ? (
        <div className="flex flex-1 flex-col items-center justify-center pb-16 text-center desktop:pb-0 desktop:pt-6">
          <IconDisc role="accent" size={80}>
            <LogIn className="size-10" />
          </IconDisc>
          <h2 className={cn(TYPE.title3, 'mt-6 text-pax-strong')}>{copy.signInUnavailableTitle}</h2>
          <p className="mt-2 max-w-copy-320 text-callout text-pax-secondary">
            {copy.signInUnavailableBody}
          </p>
        </div>
      ) : (
        <>
          {SOCIAL_PROVIDERS.length > 0 && (
            <ListGroup surface="raised" className="mt-6">
              {SOCIAL_PROVIDERS.map(({ id, Icon }) => (
                <ProviderRow
                  key={id}
                  label={copy[id]}
                  text={copy.continueWith.replace('{provider}', copy[id])}
                  Icon={Icon}
                  loading={pending === id}
                  disabled={busy}
                  onClick={() => void handleOAuth(id)}
                />
              ))}
            </ListGroup>
          )}
          {emailEnabled && (
            <>
              {SOCIAL_PROVIDERS.length > 0 && <OrDivider className="mt-4">{copy.or}</OrDivider>}
              <div className={cn('mt-4', anyError && FIELD_IN_ERROR)}>
                <TextField
                  type="email"
                  id="signin-email"
                  label={copy.emailLabel}
                  aria-invalid={Boolean(anyError)}
                  aria-describedby={anyError ? ERROR_ID : undefined}
                  name="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  autoComplete="email"
                  inputMode="email"
                  placeholder={copy.emailPlaceholder}
                  value={email}
                  readOnly={pending === 'send'}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    try {
                      signInDraftRepository.write({ email: e.target.value, resendAt });
                    } catch (cause) {
                      setLocalError(errorKey(cause));
                    }
                  }}
                  onBlur={() => {
                    if (email.trim() && !emailValid) setLocalError('invalidEmail');
                  }}
                  onKeyDown={(e) => {
                    if (submitsOnEnter(e)) void handleSendCode();
                  }}
                />
                {anyError && <ErrorLine>{anyError}</ErrorLine>}
              </div>
            </>
          )}
          {!emailEnabled && anyError && <ErrorLine>{anyError}</ErrorLine>}
        </>
      )}
    </SignInFrame>
  );
}

function SignInFrame({
  inline,
  children,
  pinned,
  pinnedFootnote,
  ...props
}: React.ComponentProps<typeof OnboardingFrame> & { inline: boolean }) {
  if (!inline)
    return (
      <OnboardingFrame {...props} pinned={pinned} pinnedFootnote={pinnedFootnote}>
        {children}
      </OnboardingFrame>
    );
  return (
    <section data-view={props.view} className="flex flex-col">
      {children}
      {pinned && (
        <div className="mt-6 flex flex-col gap-2">
          {pinned}
          {pinnedFootnote && <p className="text-footnote text-pax-secondary">{pinnedFootnote}</p>}
        </div>
      )}
    </section>
  );
}
