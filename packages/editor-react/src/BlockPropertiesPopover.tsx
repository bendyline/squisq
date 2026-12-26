import { readHeadingBuild, setHeadingBuild } from './headingBuild';
import type { BuildSpec } from '@bendyline/squisq/schemas';
/**
 * BlockPropertiesPopover
 *
 * The on-canvas "block properties" palette — the sibling of the block-template
 * badge. Anchored at the `.squisq-props-badge` chip on a heading, it edits the
 * block's playback/animation metadata:
 *
 *   - Transition  (type / direction / duration) — stored in `{[…]}` params
 *   - Build       (mode / entrance / time / earlier items) — `{[…]}` params
 *   - Duration    (`duration`)  — stored in Pandoc `dataBlockAttrs`, or in the
 *   - Start time  (`startTime`)   `{[…]}` params when the author wrote it there
 *
 * Both attribute strings are working state and every control is re-derived from
 * them, so successive edits compose. An edit of the Pandoc string alone bubbles
 * up through `onChange`; one that may rewrite both strings, through
 * `onAnnotationChange`.
 */

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { quoteAttrValue, splitKeyValueToken, tokenizeAttrTokens } from '@bendyline/squisq/markdown';
import { blockAccentStyle, secondsText, TransitionPicker } from './TransitionPicker';
import {
  readBlockAttrsTransition,
  setHeadingAttrsTransition,
  type TransitionFields,
} from './headingTransition';
import { readBlockAttrsValue, setBlockAttrsValue } from './blockProperties';
import { useEscapeDismissal } from './useEscapeDismissal';

export interface BlockPropertiesPopoverProps {
  /** DOMRect of the badge that triggered the popover (viewport coords). */
  anchorRect: DOMRect;
  /** Current `dataBlockAttrs` inner (Pandoc), or null when unset. */
  blockAttrs: string | null;
  /** `dataTemplateParams`, so a hand-typed `{[… transition=]}` reads through. */
  templateParams: string | null;
  /** Apply a new `dataBlockAttrs` inner to the heading (null clears it). */
  onChange: (nextInner: string | null) => void;
  /** Apply a paired `dataBlockAttrs` / `dataTemplateParams` transition rewrite. */
  onAnnotationChange: (next: {
    blockAttrsInner: string | null;
    templateParams: string | null;
  }) => void;
  /** Editor surface scheme. Required explicitly because this popover is portaled to `<body>`. */
  colorScheme?: 'light' | 'dark';
  /** Active document-theme accent used for focus and selected-state highlights. */
  accentColor?: string;
  onClose: () => void;
}

/** The nested transition flyout is portaled out here; don't treat it as "outside". */
const TRANSITION_FLYOUT = '.squisq-transition-flyout';

export function BlockPropertiesPopover({
  anchorRect,
  blockAttrs,
  templateParams,
  onChange,
  onAnnotationChange,
  colorScheme = 'light',
  accentColor,
  onClose,
}: BlockPropertiesPopoverProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = `squisq-block-props-portal-${useId().replace(/:/g, '')}`;
  // Working copy of the Pandoc inner; successive edits compose off it.
  const [inner, setInner] = useState<string | null>(blockAttrs);
  const [templateInner, setTemplateInner] = useState<string | null>(templateParams);
  const [style, setStyle] = useState<React.CSSProperties>(() => computeStyle(anchorRect));
  // Where the author keeps the timing. Asked once: a field emptied to be retyped
  // must not move to the other string.
  const [templateAtOpen] = useState(templateParams);
  const build = readHeadingBuild(inner, templateInner);
  const showsBuildRows = !!build && build.mode !== 'off';

  useLayoutEffect(() => {
    setStyle(computeStyle(anchorRect, panelRef.current));
  }, [anchorRect, showsBuildRows]);

  useEffect(() => {
    panelRef.current?.querySelector<HTMLElement>('button, select, input')?.focus();
  }, []);

  useEscapeDismissal(true, onClose);

  // Outside click closes. A click inside the popover OR inside the nested
  // transition flyout (portaled elsewhere in the DOM) is kept open.
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement;
      const inPanel = panelRef.current?.contains(target);
      const inFlyout = target.closest?.(TRANSITION_FLYOUT);
      if (!inPanel && !inFlyout) onClose();
    };
    // Capture: drawings, diagrams and code snippets keep their presses to themselves.
    const id = requestAnimationFrame(() =>
      document.addEventListener('pointerdown', onPointerDown, true),
    );
    return () => {
      cancelAnimationFrame(id);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [onClose]);

  const applyBoth = (next: { blockAttrsInner: string | null; templateParams: string | null }) => {
    setInner(next.blockAttrsInner);
    setTemplateInner(next.templateParams);
    onAnnotationChange(next);
  };

  const onBuild = (next?: BuildSpec) => applyBoth(setHeadingBuild(inner, templateInner, next));
  const selectStyle: React.CSSProperties = {
    color: 'var(--squisq-text)',
    background: 'var(--squisq-input-bg)',
    border: '1px solid var(--squisq-border)',
    padding: '4px 6px',
    minWidth: 0,
  };
  const transition = readBlockAttrsTransition(inner, templateInner);
  const onTransition = (next: TransitionFields) =>
    applyBoth(setHeadingAttrsTransition(inner, templateInner, next));

  // The attribute block wins where both strings hold a value, as it does in core.
  const timing = (key: 'duration' | 'startTime') =>
    secondsText(readBlockAttrsValue(inner, key) || readBlockAttrsValue(templateInner, key));
  const onTiming = (key: 'duration' | 'startTime', value: string) => {
    if (readBlockAttrsValue(templateAtOpen, key)) {
      applyBoth({
        blockAttrsInner: setBlockAttrsValue(inner, key, ''),
        templateParams: setTemplateParam(templateInner, key, value),
      });
      return;
    }
    const next = setBlockAttrsValue(inner, key, value);
    setInner(next);
    onChange(next);
  };

  return createPortal(
    <div
      ref={panelRef}
      id={panelId}
      className="squisq-block-props-popover"
      data-theme={colorScheme}
      role="dialog"
      aria-label="Block properties"
      style={{ ...style, ...blockAccentStyle(accentColor) }}
    >
      <div className="squisq-block-props-row">
        <span className="squisq-block-props-label">Transition</span>
        <TransitionPicker
          value={transition}
          onChange={onTransition}
          colorScheme={colorScheme}
          accentColor={accentColor}
        />
      </div>

      <div className="squisq-block-props-row">
        <label className="squisq-block-props-label" htmlFor={`${panelId}-build`}>
          Build
        </label>
        <select
          id={`${panelId}-build`}
          style={selectStyle}
          value={build?.mode ?? ''}
          onChange={(e) =>
            onBuild(
              e.target.value ? { ...build, mode: e.target.value as BuildSpec['mode'] } : undefined,
            )
          }
        >
          <option value="">Default</option>
          <option value="off">Show all</option>
          <option value="items">Each list item</option>
          <option value="branches">Each list branch</option>
          <option value="chunks">Each content chunk</option>
        </select>
      </div>
      {build && showsBuildRows && (
        <>
          <div className="squisq-block-props-row">
            <label className="squisq-block-props-label" htmlFor={`${panelId}-effect`}>
              Entrance
            </label>
            <select
              id={`${panelId}-effect`}
              style={selectStyle}
              value={build.effect ?? 'fadeInUp'}
              onChange={(e) => onBuild({ ...build, effect: e.target.value as BuildSpec['effect'] })}
            >
              <option value="appear">Appear</option>
              <option value="fadeIn">Fade</option>
              <option value="fadeInUp">Rise</option>
              <option value="slideIn">Fly in</option>
            </select>
          </div>
          <div className="squisq-block-props-row">
            <span className="squisq-block-props-label">Build time</span>
            <NumberField
              value={build.duration === undefined ? '' : String(build.duration)}
              placeholder="0.4"
              ariaLabel="Build entrance duration in seconds"
              onChange={(value) => {
                const seconds = Number(value);
                if (!value || (Number.isFinite(seconds) && seconds >= 0))
                  onBuild({ ...build, duration: value ? seconds : undefined });
              }}
            />
          </div>
          <div className="squisq-block-props-row">
            <label className="squisq-block-props-label" htmlFor={`${panelId}-previous`}>
              Earlier items
            </label>
            <select
              id={`${panelId}-previous`}
              style={selectStyle}
              value={build.previous ?? 'keep'}
              onChange={(e) =>
                onBuild({ ...build, previous: e.target.value as BuildSpec['previous'] })
              }
            >
              <option value="keep">Keep visible</option>
              <option value="dim">Dim</option>
            </select>
          </div>
          <p style={{ color: 'var(--squisq-text-muted)', fontSize: 12 }}>
            Preview builds with the slide arrow controls. Video follows narration or estimated
            reading time.
          </p>
        </>
      )}
      <div className="squisq-block-props-row">
        <span className="squisq-block-props-label">Duration</span>
        <NumberField
          value={timing('duration')}
          placeholder="auto"
          ariaLabel="Block duration in seconds"
          onChange={(v) => onTiming('duration', v)}
        />
      </div>

      <div className="squisq-block-props-row">
        <span className="squisq-block-props-label">Start time</span>
        <NumberField
          value={timing('startTime')}
          placeholder="—"
          ariaLabel="Block start time in seconds"
          onChange={(v) => onTiming('startTime', v)}
        />
      </div>
    </div>,
    document.body,
  );
}

function NumberField({
  value,
  placeholder,
  ariaLabel,
  onChange,
}: {
  value: string;
  placeholder: string;
  ariaLabel: string;
  onChange: (v: string) => void;
}) {
  // The text being typed: a value read back as a number loses the zero of "1.0".
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <div className="squisq-block-props-numfield">
      <input
        type="number"
        min="0"
        step="0.1"
        className="squisq-block-props-input"
        placeholder={placeholder}
        value={draft ?? value}
        onChange={(e) => {
          setDraft(e.target.value);
          onChange(e.target.value);
        }}
        onBlur={() => setDraft(null)}
        aria-label={ariaLabel}
      />
      <span className="squisq-block-props-unit">sec</span>
    </div>
  );
}

/** Set (or, for an empty value, remove) one param of a `{[…]}` annotation, in its place. */
function setTemplateParam(params: string | null, key: string, value: string): string | null {
  const tokens = tokenizeAttrTokens(params ?? '');
  const at = tokens.findIndex((token) => splitKeyValueToken(token)?.key === key);
  const written = value.trim() ? [`${key}=${quoteAttrValue(value.trim())}`] : [];
  if (at < 0) tokens.push(...written);
  else tokens.splice(at, 1, ...written);
  return tokens.join(' ') || null;
}

/** Place the panel on the side of the badge that holds it, or else scroll it on the roomier side. */
function computeStyle(rect: DOMRect, element?: HTMLElement | null): React.CSSProperties {
  const panel = element?.getBoundingClientRect();
  const width = panel?.width ?? 280;
  // The scroll height is the full content; the box can already be capped.
  const height = element ? element.scrollHeight + 2 : 160;
  const margin = 8;
  const gap = 6;
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  const below = vh - rect.bottom - gap - margin;
  const above = rect.top - gap - margin;
  const room = height <= below || below >= above ? below : above;
  const top = room === below ? rect.bottom + gap : rect.top - gap - Math.min(height, above);
  const maxLeft = Math.max(margin, vw - width - margin);
  const left = Math.min(Math.max(margin, rect.left), maxLeft);

  return {
    position: 'fixed',
    top,
    left,
    maxHeight: room,
    overflowY: 'auto',
    // The stylesheet's width leaves out padding, which the cap must include.
    ...(panel?.width ? { width, boxSizing: 'border-box' } : {}),
    zIndex: 9999,
  };
}
