import React, { Component } from 'react';

class ApplicationErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('Unhandled application render error:', error, errorInfo.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <main className="page-state" role="alert">
        <h1>We couldn’t load your workspace</h1>
        <p>Reload the page to try again. If the problem continues, contact your administrator.</p>
        {process.env.NODE_ENV !== 'production' && <pre>{error.message}</pre>}
        <button type="button" onClick={() => window.location.reload()}>Reload workspace</button>
      </main>
    );
  }
}

export default ApplicationErrorBoundary;
