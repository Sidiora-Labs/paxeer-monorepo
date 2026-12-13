'use client';

import { Component, type ReactNode } from 'react';
import { clientCrash } from '@/core/app-foundation/client-crash';

const positions = {
  'top-bar': 'min-h-header-height',
  ticker: 'max-md:hidden',
  sidebar: 'fixed left-0 top-0 z-[var(--sl-z-rail)] w-rail-width max-md:hidden',
  'bottom-bar': 'fixed inset-x-0 bottom-0 z-[var(--sl-z-rail)] min-h-bottom-nav md:hidden',
  more: 'fixed inset-x-0 bottom-[calc(var(--sl-bottom-nav-height)+env(safe-area-inset-bottom,0px))] z-[var(--sl-z-rail)] md:hidden',
  footer: '',
  page: 'flex-1',
};

interface Props {
  region: keyof typeof positions;
  pathname: string;
  children: ReactNode;
}

export class RegionBoundary extends Component<Props> {
  state = { failed: false, pathname: this.props.pathname };

  // Reset failed regions without remounting healthy shell controls on every navigation.
  static getDerivedStateFromProps(props: Props, state: { pathname: string }) {
    return props.pathname !== state.pathname ? { failed: false, pathname: props.pathname } : null;
  }

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error) {
    clientCrash(error, this.props.region);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    const { region } = this.props;
    return (
      <div
        data-failed-region={region}
        className={`flex items-center justify-center bg-surface-1 text-sm text-text-muted ${positions[region]}`}
      >
        <button
          type="button"
          aria-label={`Retry ${region.replace('-', ' ')}`}
          className="min-h-touch-target-min px-2 font-semibold text-accent hover:underline"
          onClick={() => this.setState({ failed: false })}
        >
          Retry
        </button>
      </div>
    );
  }
}
