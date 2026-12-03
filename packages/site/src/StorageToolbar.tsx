/**
 * StorageToolbar — Slot-based document storage controls.
 *
 * Provides a dropdown to select from 10 document slots plus Save/Load/Clear
 * buttons. Each slot can hold a markdown document and associated media.
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import type { SlotMeta } from './slotStorage';
import { SLOT_COUNT, getAllSlotMeta, saveSlot, loadSlot, clearSlot } from './slotStorage';

// ============================================
// Types
// ============================================

interface StorageToolbarProps {
  /** Current markdown source to save */
  currentSource: string;
  /** Called when a slot is loaded */
  onLoad: (markdown: string) => void;
  /** Whether the site is in dark mode */
  isDark: boolean;
  /** Currently active slot (lifted to parent for MediaProvider) */
  activeSlot: number | null;
  /** Called when user selects a slot */
  onSlotChange: (slot: number | null) => void;
}

// ============================================
// Styles
// ============================================

function btnStyle(
  _isDark: boolean,
  variant: 'default' | 'primary' | 'danger' = 'default',
): React.CSSProperties {
  const base: React.CSSProperties = {
    fontSize: 12,
    fontFamily: 'system-ui, -apple-system, sans-serif',
    padding: '4px 10px',
    cursor: 'pointer',
    borderRadius: 0,
  };

  switch (variant) {
    case 'primary':
      return {
        ...base,
        background: '#8B6914',
        color: '#fff',
        border: '1px solid #7a5c10',
      };
    case 'danger':
      return {
        ...base,
        background: '#d4a373',
        color: '#fff',
        border: '1px solid #b8895a',
      };
    default:
      return {
        ...base,
        background: '#E8DFC6',
        color: '#4a3c1f',
        border: '1px solid #c9b98a',
      };
  }
}

// ============================================
// Component
// ============================================

export function StorageToolbar({
  currentSource,
  onLoad,
  isDark,
  activeSlot,
  onSlotChange,
}: StorageToolbarProps) {
  const [slotMetas, setSlotMetas] = useState<(SlotMeta | null)[] | null>(null);
  const [listFailed, setListFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string>('');
  const statusTimer = useRef<ReturnType<typeof setTimeout>>();
  const latestList = useRef<Promise<(SlotMeta | null)[]>>();

  // Load slot metadata on mount and after mutations
  const refreshMetas = useCallback(async () => {
    const request = getAllSlotMeta();
    latestList.current = request;
    try {
      const metas = await request;
      if (request === latestList.current) {
        setSlotMetas(metas);
        setListFailed(false);
      }
    } catch {
      if (request === latestList.current) {
        setSlotMetas(null);
        setListFailed(true);
      }
    }
  }, []);

  useEffect(() => {
    void refreshMetas();
    return () => {
      latestList.current = undefined;
      clearTimeout(statusTimer.current);
    };
  }, [refreshMetas]);

  const flash = useCallback((msg: string, persistent = false) => {
    setStatus(msg);
    if (statusTimer.current) clearTimeout(statusTimer.current);
    if (!persistent) statusTimer.current = setTimeout(() => setStatus(''), 2000);
  }, []);

  const handleSlotSelect = useCallback(
    (e: React.ChangeEvent<HTMLSelectElement>) => {
      const val = e.target.value;
      onSlotChange(val === '' ? null : parseInt(val, 10));
    },
    [onSlotChange],
  );

  async function handleAction(action: 'Save' | 'Load' | 'Clear') {
    if (activeSlot === null) return;
    setBusy(true);
    try {
      if (action === 'Load') {
        const markdown = await loadSlot(activeSlot);
        if (markdown === null) {
          flash('Slot is empty');
        } else {
          onLoad(markdown);
          flash(`Loaded Slot ${activeSlot + 1}`);
        }
      } else {
        if (action === 'Save') await saveSlot(activeSlot, currentSource);
        else await clearSlot(activeSlot);
        await refreshMetas();
        flash(`${action === 'Save' ? 'Saved to' : 'Cleared'} Slot ${activeSlot + 1}`);
      }
    } catch {
      flash(`${action} failed for Slot ${activeSlot + 1}. Try ${action} again.`, true);
    } finally {
      setBusy(false);
    }
  }

  // Build dropdown options
  const slotOptions = Array.from({ length: SLOT_COUNT }, (_, i) => {
    const meta = slotMetas?.[i];
    const label = meta?.lastModified
      ? `${meta.name} (${new Date(meta.lastModified).toLocaleDateString()})`
      : (meta?.name ?? `Slot ${i + 1}${meta === null ? ' — empty' : ''}`);
    return { value: i, label };
  });

  const slotIsEmpty = activeSlot !== null && slotMetas?.[activeSlot] === null;

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <label
        style={{
          fontSize: 12,
          fontFamily: 'system-ui, -apple-system, sans-serif',
          color: '#4a3c1f',
          display: 'flex',
          alignItems: 'center',
          gap: 4,
        }}
      >
        Storage:
        <select
          disabled={busy}
          value={activeSlot === null ? '' : activeSlot}
          onChange={handleSlotSelect}
          style={{
            fontSize: 12,
            fontFamily: 'system-ui, -apple-system, sans-serif',
            padding: '4px 6px',
            background: '#FFFDF7',
            color: '#4a3c1f',
            border: '1px solid #c9b98a',
            borderRadius: 0,
            maxWidth: 200,
          }}
        >
          <option value="">– none –</option>
          {slotOptions.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </label>

      {activeSlot !== null && (
        <>
          <button
            style={btnStyle(isDark, 'primary')}
            onClick={() => handleAction('Save')}
            disabled={busy}
            title="Save current document to this slot"
          >
            Save
          </button>
          <button
            style={btnStyle(isDark)}
            onClick={() => handleAction('Load')}
            disabled={busy || slotIsEmpty}
            title={slotIsEmpty ? 'Slot is empty' : 'Load document from this slot'}
          >
            Load
          </button>
          <button
            style={btnStyle(isDark, 'danger')}
            onClick={() => handleAction('Clear')}
            disabled={busy || slotIsEmpty || slotMetas === null}
            title={slotIsEmpty ? 'Slot is empty' : 'Clear this slot'}
          >
            Clear
          </button>
        </>
      )}

      {listFailed && (
        <span role="alert">
          Could not read the slot list. <button onClick={refreshMetas}>Retry</button>
        </span>
      )}
      <span role="status" style={{ fontSize: 11, color: '#8a7a5a', fontStyle: 'italic' }}>
        {status}
      </span>
    </div>
  );
}
