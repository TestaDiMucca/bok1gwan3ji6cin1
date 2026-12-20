import { Component, type ReactNode } from 'react';
import { leagueCopy } from '#copy/en/league';
import { worldBasePath } from '#api/world-scope';

export class RouteRecovery extends Component<
  { children: ReactNode; resetKey: string; application?: boolean },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(previous: Readonly<{ resetKey: string }>) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey)
      this.setState({ failed: false });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="page-layout">
        <p role="alert">{leagueCopy.routeError}</p>
        {(this.props.application || this.props.resetKey.includes('/manage')) && (
          <p>{leagueCopy.routeDraftWarning}</p>
        )}
        <button type="button" onClick={() => window.location.reload()}>
          {leagueCopy.reloadPage}
        </button>
        {this.props.application && <a href={worldBasePath() || '/'}>{leagueCopy.home}</a>}
      </main>
    );
  }
}
