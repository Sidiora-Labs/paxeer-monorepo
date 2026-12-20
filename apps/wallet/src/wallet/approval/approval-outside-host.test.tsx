// @vitest-environment jsdom
import { act, StrictMode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi, type MockInstance } from 'vitest';
import { ethers } from 'ethers';
import type { ConfirmRequest } from '@sidioralabs/paxeer-wallet';
import * as observability from '@/lib/observability';
import { ApprovalHost, ApprovalHostMissingError, useReviewedRequest } from './ApprovalHost';
import { APPROVAL_INERT_MS } from './host';
import type { ReviewedRequest } from './request';

const ACCOUNT = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const TO = '0x1111111111111111111111111111111111111111';
const VALUE = ethers.parseEther('1.5');
const review: ReviewedRequest = {
  kind: 'transaction',
  account: ACCOUNT,
  transaction: { to: TO, value: VALUE, chainId: 125, data: '0x' },
};
const request: ConfirmRequest = {
  method: 'eth_sendTransaction',
  params: [{ from: ACCOUNT, to: TO, value: ethers.toQuantity(VALUE), chainId: '0x7d', data: '0x' }],
};
let container: HTMLDivElement;
let root: Root;
let reports: MockInstance<typeof observability.captureError>;

function Review({ onRegistered }: { onRegistered?: (release: () => void) => void }) {
  const register = useReviewedRequest();
  return (
    <button
      onClick={() => {
        const release = register(review);
        onRegistered?.(release);
      }}
    >
      Register review
    </button>
  );
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  reports = vi.spyOn(observability, 'captureError');
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function press(label: string) {
  const button = Array.from(document.querySelectorAll('button')).find(
    (entry) => entry.textContent === label
  );
  expect(button, label).toBeDefined();
  await act(async () => button!.click());
}

async function review_function_outside_the_approval_host_throws_in_development_and_under_test() {
  for (const mode of ['test', 'development'] as const) {
    vi.stubEnv('NODE_ENV', mode);
    await expect(act(async () => root.render(<Review />))).rejects.toBeInstanceOf(
      ApprovalHostMissingError
    );
    expect(container.childNodes).toHaveLength(0);
    expect(reports).not.toHaveBeenCalled();
  }
}
test(
  review_function_outside_the_approval_host_throws_in_development_and_under_test.name,
  review_function_outside_the_approval_host_throws_in_development_and_under_test
);

async function review_function_outside_the_approval_host_reports_once_in_a_built_app() {
  vi.stubEnv('NODE_ENV', 'production');
  function reviews() {
    return (
      <StrictMode>
        <Review />
        <Review />
        <Review />
      </StrictMode>
    );
  }
  await act(async () => root.render(reviews()));
  expect(container.querySelectorAll('button')).toHaveLength(3);
  await act(async () => root.render(reviews()));
  await act(async () => root.render(null));
  await act(async () => root.render(reviews()));
  expect(container.querySelectorAll('button')).toHaveLength(3);
  expect(reports).toHaveBeenCalledExactlyOnceWith(
    expect.any(ApprovalHostMissingError),
    'approval_host_missing'
  );
  const [error, context, ...fields] = reports.mock.calls[0];
  expect(fields).toEqual([]);
  const reported = JSON.stringify({
    error,
    context,
    message: (error as Error).message,
    stack: (error as Error).stack,
  });
  expect(reported).not.toMatch(/0x[0-9a-f]{40}/i);
  for (const value of [ACCOUNT, TO, VALUE.toString(), ethers.toQuantity(VALUE), '1.5']) {
    expect(reported).not.toContain(value);
  }
  expect(reported).not.toMatch(/account|recipient|amount/);
}
test(
  review_function_outside_the_approval_host_reports_once_in_a_built_app.name,
  review_function_outside_the_approval_host_reports_once_in_a_built_app
);

async function registration_outside_the_approval_host_in_a_built_app_leaves_the_request_to_the_prompt() {
  vi.stubEnv('NODE_ENV', 'production');
  let release: (() => void) | undefined;
  let confirm!: Parameters<Parameters<typeof ApprovalHost>[0]['children']>[0];
  await act(async () => {
    root.render(
      <>
        <Review
          onRegistered={(value) => {
            release = value;
          }}
        />
        <ApprovalHost>
          {(handler) => {
            confirm = handler;
            return null;
          }}
        </ApprovalHost>
      </>
    );
  });
  await press('Register review');
  expect(release).toBeTypeOf('function');
  let pending!: Promise<boolean>;
  let resolved = false;
  await act(async () => {
    pending = confirm(request);
    void pending.then(() => {
      resolved = true;
    });
  });
  const prompt = document.querySelector('dialog');
  expect(prompt?.querySelector('h2')?.textContent).toBe('Approve request');
  expect(prompt?.textContent).toContain(ACCOUNT);
  expect(prompt?.textContent).toContain(TO);
  expect(prompt?.textContent).toContain('1.5 PAX');
  expect(resolved).toBe(false);
  expect(() => release!()).not.toThrow();
  await act(async () => vi.advanceTimersByTime(APPROVAL_INERT_MS));
  await press('Approve');
  await expect(pending).resolves.toBe(true);
  expect(document.querySelector('dialog')).toBeNull();
}
test(
  registration_outside_the_approval_host_in_a_built_app_leaves_the_request_to_the_prompt.name,
  registration_outside_the_approval_host_in_a_built_app_leaves_the_request_to_the_prompt
);

async function review_function_inside_the_approval_host_registers_as_before() {
  for (const mode of ['test', 'development', 'production'] as const) {
    vi.stubEnv('NODE_ENV', mode);
    let release: (() => void) | undefined;
    let confirm!: Parameters<Parameters<typeof ApprovalHost>[0]['children']>[0];
    await act(async () => {
      root.render(
        <ApprovalHost key={mode}>
          {(handler) => {
            confirm = handler;
            return (
              <Review
                onRegistered={(value) => {
                  release = value;
                }}
              />
            );
          }}
        </ApprovalHost>
      );
    });
    await press('Register review');
    await act(async () => {
      await expect(confirm(request)).resolves.toBe(true);
    });
    expect(document.querySelector('dialog')).toBeNull();
    expect(reports).not.toHaveBeenCalled();
    let second!: Promise<boolean>;
    await act(async () => {
      second = confirm(request);
    });
    expect(document.querySelector('dialog')?.textContent).toContain('Approve request');
    await press('Reject');
    await expect(second).resolves.toBe(false);
    expect(() => release!()).not.toThrow();
    expect(reports).not.toHaveBeenCalled();
  }
}
test(
  review_function_inside_the_approval_host_registers_as_before.name,
  review_function_inside_the_approval_host_registers_as_before
);

function error_of_a_missing_approval_host_carries_its_own_type_and_code() {
  const error = new ApprovalHostMissingError();
  expect(error).toBeInstanceOf(Error);
  expect(error).toBeInstanceOf(ApprovalHostMissingError);
  expect(error.name).toBe('ApprovalHostMissingError');
  expect(error.code).toBe('approval_host_missing');
  expect(error.message).toContain('useReviewedRequest');
  expect(error.message).toContain('rendered outside the approval host');
}
test(
  error_of_a_missing_approval_host_carries_its_own_type_and_code.name,
  error_of_a_missing_approval_host_carries_its_own_type_and_code
);
