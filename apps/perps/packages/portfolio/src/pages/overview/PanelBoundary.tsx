import React from "react";

export class PanelBoundary extends React.Component<React.PropsWithChildren> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <div role="alert" className="oui-p-4 oui-text-sm">
          This panel could not load. Please refresh to try again.
        </div>
      );
    }
    return this.props.children;
  }
}
