'use client';

/**
 * Mounts every registered session host (`registerShellHost`) once, on both interfaces, in the
 * shell's signed-in branch. Each host has its own error boundary: a failing host draws nothing and
 * leaves the shell standing.
 */
import { Fragment, useSyncExternalStore } from 'react';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { shellHosts, subscribeShellHosts } from './registerShellRoute';

export function ShellSessionHosts(): JSX.Element {
  const hosts = useSyncExternalStore(subscribeShellHosts, shellHosts, shellHosts);
  return (
    <>
      {hosts.map(([id, Host]) => (
        <Fragment key={id}>
          <ErrorBoundary fallback={<span hidden />}>
            <Host />
          </ErrorBoundary>
        </Fragment>
      ))}
    </>
  );
}
