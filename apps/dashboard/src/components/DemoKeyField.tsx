import { useState } from 'react';
import { getDemoKey, setDemoKey } from '../data/twin.ts';
import { Icon } from './Icon.tsx';

interface Props {
  /** Called after the key is saved or forgotten, so the parent can re-render. */
  onChange?: () => void;
}

/**
 * Where the operator types the demo key (ingest-api's admin key). It is only kept for this
 * browser tab (sessionStorage), and shown as dots like a password.
 */
export function DemoKeyField({ onChange }: Props) {
  // Read from storage on every render, so every key box on the page agrees: saving or forgetting
  // the key in one box updates the others the next time they draw.
  const [, setKeyVersion] = useState(0);
  const saved = getDemoKey() !== '';
  const [draft, setDraft] = useState('');

  if (saved) {
    return (
      <p className="demo-key demo-key--saved small">
        <Icon name="key" /> Demo key saved for this tab.
        <button
          type="button"
          className="link-button small"
          onClick={() => {
            setDemoKey('');
            setKeyVersion((v) => v + 1);
            onChange?.();
          }}
        >
          Forget it
        </button>
      </p>
    );
  }

  return (
    <form
      className="demo-key"
      onSubmit={(e) => {
        e.preventDefault(); // stop the browser reloading the page on submit
        if (!draft.trim()) return;
        setDemoKey(draft.trim());
        setDraft('');
        setKeyVersion((v) => v + 1);
        onChange?.();
      }}
    >
      <label className="demo-key__label small" htmlFor="demo-key">
        Demo key <span className="muted">(ask the team for ingest-api's admin key)</span>
      </label>
      <div className="demo-key__row">
        <input
          id="demo-key"
          type="password"
          autoComplete="off"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Paste the key"
        />
        <button type="submit" className="button button--ghost">
          Save
        </button>
      </div>
    </form>
  );
}
