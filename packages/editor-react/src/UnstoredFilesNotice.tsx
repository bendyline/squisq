import { useEffect, useState } from 'react';
import { useEditorContext } from './EditorContext';
import { onFileStoring } from './utils/unstoredFiles';

/** Names the inserted, dropped and pasted files the host did not store, and why. */
export function UnstoredFilesNotice() {
  const { mediaProvider } = useEditorContext();
  const [unstored, setUnstored] = useState<ReadonlyMap<string, string>>(new Map());

  useEffect(() => {
    setUnstored(new Map());
    if (!mediaProvider) return;
    return onFileStoring(mediaProvider, (name, reason) =>
      setUnstored((current) => {
        if (reason === null && !current.has(name)) return current;
        const next = new Map(current);
        if (reason === null) next.delete(name);
        else next.set(name, reason);
        return next;
      }),
    );
  }, [mediaProvider]);

  if (unstored.size === 0) return null;
  return (
    <div className="squisq-media-bin-problems" role="alert">
      <div>
        {[...unstored].map(([name, reason]) => (
          <div key={name}>{`${name} was not stored: ${reason}`}</div>
        ))}
      </div>
      <button type="button" aria-label="Dismiss" onClick={() => setUnstored(new Map())}>
        ×
      </button>
    </div>
  );
}
