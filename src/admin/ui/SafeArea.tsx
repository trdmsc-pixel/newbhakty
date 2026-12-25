import React from "react";
import { RotateCcw } from "lucide-react";

type Props = { name: string; /** A new value clears the error, so moving elsewhere always works. */ resetKey?: string; children?: React.ReactNode };

/** If one part of the admin breaks, only that part says so. The rest of the page stays, and so does the draft. */
export class SafeArea extends React.Component {
  declare props: Props;
  declare setState: (s: { error: Error | null }) => void;
  state: { error: Error | null } = { error: null };
  tries = 0;
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) {
    console.error(`[admin] ${this.props.name}`, error);
    // Most breaks are a one-off: draw it again once before saying anything.
    if (this.tries++ < 1) window.setTimeout(() => this.setState({ error: null }), 60);
  }
  componentDidUpdate(prev: Props) {
    if (prev.resetKey === this.props.resetKey) return;
    this.tries = 0;
    if (this.state.error) this.setState({ error: null });
  }
  render() {
    if (!this.state.error) return this.props.children;
    if (this.tries < 2) return null;
    return (
      <div className="a-safe" role="alert">
        <p><strong>{this.props.name} could not be shown.</strong> Your draft is safe.</p>
        <small>{this.state.error.message.slice(0, 160)}</small>
        <button type="button" onClick={() => { this.tries = 1; this.setState({ error: null }); }}><RotateCcw size={15} aria-hidden /> Try again</button>
      </div>
    );
  }
}

/** Loading shapes that never leave you stuck: after a few seconds there is a way out. */
export const Loading: React.FC<{ label: string }> = ({ label }) => {
  const [slow, setSlow] = React.useState(false);
  React.useEffect(() => { const t = window.setTimeout(() => setSlow(true), 9000); return () => window.clearTimeout(t); }, []);
  return <>
    {slow && <div className="a-safe" role="alert"><p><strong>This is taking longer than usual.</strong> Your draft is safe.</p><button type="button" onClick={() => window.location.reload()}><RotateCcw size={15} aria-hidden /> Load again</button></div>}
    <div className="a-skeleton" role="status" aria-label={label}><i/><i/><i/><i/></div>
  </>;
};
