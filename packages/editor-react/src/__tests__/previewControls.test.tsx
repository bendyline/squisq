import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { compileTheme, resolveTheme } from '@bendyline/squisq/schemas';
import type {
  CustomTemplateDefinition,
  Doc,
  Theme,
  ViewportPreset,
} from '@bendyline/squisq/schemas';
import { setFrontmatterValues } from '@bendyline/squisq/markdown';
import {
  writeCustomThemesToFrontmatter,
  writeCustomTemplatesToFrontmatter,
  FRONTMATTER_CUSTOM_THEMES_KEY,
  FRONTMATTER_CUSTOM_TEMPLATES_KEY,
} from '@bendyline/squisq/doc';
import { EditorProvider, useEditorContext } from '../EditorContext';
import {
  PreviewModeSwitch,
  PreviewSettingsProvider,
  PreviewToolbarControls,
  ThemeDesignerDock,
  usePreviewSettings,
} from '../PreviewControls';
import { Toolbar } from '../Toolbar';
import {
  clearThemeLibrary,
  CustomThemeProvider,
  saveLibraryTheme,
  useDocCustomThemes,
} from '../customThemes';

function ModeProbe() {
  const { activeDisplayMode, activeThemeId, activeTransformStyle } = usePreviewSettings();
  return (
    <div
      data-testid="active-mode"
      data-theme-id={activeThemeId}
      data-transform-style={activeTransformStyle}
    >
      {activeDisplayMode}
    </div>
  );
}

function ViewportProbe() {
  const { activePreset, setSelectedPreset, setSelectedDisplayMode } = usePreviewSettings();
  return (
    <>
      <button type="button" onClick={() => setSelectedDisplayMode('page')}>
        Choose document
      </button>
      <button type="button" onClick={() => setSelectedDisplayMode('video')}>
        Choose video
      </button>
      <button type="button" onClick={() => setSelectedPreset('square')}>
        Choose square
      </button>
      <div data-testid="active-preset">{activePreset}</div>
    </>
  );
}

function ViewportHarness({
  defaultViewportPreset,
  docOverride,
}: {
  defaultViewportPreset?: ViewportPreset;
  docOverride?: Doc;
}) {
  const { doc } = useEditorContext();
  return (
    <PreviewSettingsProvider doc={docOverride ?? doc} defaultViewportPreset={defaultViewportPreset}>
      <ViewportProbe />
    </PreviewSettingsProvider>
  );
}

function PreviewHarness() {
  const { doc } = useEditorContext();
  return (
    <PreviewSettingsProvider doc={doc}>
      <PreviewModeSwitch />
      <ModeProbe />
    </PreviewSettingsProvider>
  );
}

function PreviewToolbarHarness({
  displayMode,
  showMode = false,
}: { displayMode?: 'video'; showMode?: boolean } = {}) {
  const { doc } = useEditorContext();
  return (
    <PreviewSettingsProvider doc={doc}>
      <PreviewToolbarControls displayMode={displayMode} />
      {showMode && <ModeProbe />}
    </PreviewSettingsProvider>
  );
}

function UseTabHarness() {
  const { activeView, doc } = useEditorContext();
  return (
    <PreviewSettingsProvider doc={doc}>
      <Toolbar />
      <ModeProbe />
      <div data-testid="active-view">{activeView}</div>
    </PreviewSettingsProvider>
  );
}

function LibraryThemeProbe() {
  const { activeTheme, setSelectedThemeId } = usePreviewSettings();
  const { markdownSource } = useEditorContext();
  return (
    <>
      <button type="button" onClick={() => setSelectedThemeId('library-theme')}>
        Select library theme
      </button>
      <div data-testid="active-theme-name">{activeTheme.name}</div>
      <pre data-testid="markdown-source">{markdownSource}</pre>
    </>
  );
}

function LibraryThemeHarness() {
  const { doc } = useEditorContext();
  const { docThemes, onDocThemesChange } = useDocCustomThemes();
  return (
    <CustomThemeProvider docThemes={docThemes} onDocThemesChange={onDocThemesChange}>
      <PreviewSettingsProvider doc={doc}>
        <LibraryThemeProbe />
      </PreviewSettingsProvider>
    </CustomThemeProvider>
  );
}

function DocSettings({ children }: { children: ReactNode }) {
  const { doc } = useEditorContext();
  return <PreviewSettingsProvider doc={doc}>{children}</PreviewSettingsProvider>;
}

function CoverSlideProbe() {
  const {
    activeCoverSlide,
    activeCoverSlideDuration,
    activeCoverSlidePlayback,
    activeCoverSlideTemplate,
    setCoverSlideDuration,
    setCoverSlideEnabled,
    setCoverSlidePlayback,
    setCoverSlideTemplate,
  } = usePreviewSettings();
  const { markdownSource } = useEditorContext();
  return (
    <>
      <button type="button" onClick={() => setCoverSlideEnabled(false)}>
        Hide cover slide
      </button>
      <button type="button" onClick={() => setCoverSlideEnabled(true)}>
        Use default cover slide
      </button>
      <button type="button" onClick={() => setCoverSlideTemplate('sectionHeader')}>
        Use section header cover
      </button>
      <button type="button" onClick={() => setCoverSlideDuration(4.5)}>
        Use longer cover
      </button>
      <button type="button" onClick={() => setCoverSlidePlayback('overlay')}>
        Play video underneath
      </button>
      <div
        data-testid="active-cover-slide"
        data-template={activeCoverSlideTemplate}
        data-duration={activeCoverSlideDuration}
        data-playback={activeCoverSlidePlayback}
      >
        {String(activeCoverSlide)}
      </div>
      <pre data-testid="markdown-source">{markdownSource}</pre>
    </>
  );
}

function VideoLoopProbe() {
  const { activeVideoLoop, setVideoLoopEnabled } = usePreviewSettings();
  const { markdownSource } = useEditorContext();
  return (
    <>
      <button type="button" onClick={() => setVideoLoopEnabled(true)}>
        Enable video loop
      </button>
      <button type="button" onClick={() => setVideoLoopEnabled(false)}>
        Disable video loop
      </button>
      <div data-testid="active-video-loop">{String(activeVideoLoop)}</div>
      <pre data-testid="markdown-source">{markdownSource}</pre>
    </>
  );
}

function DashboardProbe() {
  const {
    activeDashboardLayout,
    activeDashboardTitle,
    activeDashboardStyle,
    dashboardLayoutOptions,
    setDashboardLayout,
    setDashboardTitleEnabled,
    setDashboardStyle,
  } = usePreviewSettings();
  const { markdownSource } = useEditorContext();
  return (
    <>
      <button type="button" onClick={() => setDashboardLayout('grid-2x2')}>
        Choose grid layout
      </button>
      <button type="button" onClick={() => setDashboardLayout(null)}>
        Choose auto layout
      </button>
      <button type="button" onClick={() => setDashboardTitleEnabled(false)}>
        Hide dashboard title
      </button>
      <button type="button" onClick={() => setDashboardTitleEnabled(true)}>
        Show dashboard title
      </button>
      <button type="button" onClick={() => setDashboardStyle('card')}>
        Choose card style
      </button>
      <button type="button" onClick={() => setDashboardStyle(null)}>
        Choose basic style
      </button>
      <div
        data-testid="active-dashboard"
        data-layout={activeDashboardLayout}
        data-title={String(activeDashboardTitle)}
        data-style={activeDashboardStyle}
        data-custom-options={dashboardLayoutOptions
          .filter((option) => option.custom)
          .map((option) => option.id)
          .join(',')}
      >
        {dashboardLayoutOptions.map((option) => option.id).join(',')}
      </div>
      <pre data-testid="markdown-source">{markdownSource}</pre>
    </>
  );
}

function PipShapeProbe() {
  const { activePipShape, setPipShape } = usePreviewSettings();
  const { markdownSource } = useEditorContext();
  return (
    <>
      <button type="button" onClick={() => setPipShape('wide')}>
        Use wide PIP
      </button>
      <button type="button" onClick={() => setPipShape('square')}>
        Use default square PIP
      </button>
      <div data-testid="active-pip-shape">{activePipShape}</div>
      <pre data-testid="markdown-source">{markdownSource}</pre>
    </>
  );
}

function ManagedDefaultsProbe() {
  const {
    activeThemeId,
    activeTransformStyle,
    activeCaptionStyle,
    activeCaptionsEnabled,
    setSelectedThemeId,
    setSelectedTransformStyle,
    setCaptionMode,
  } = usePreviewSettings();
  const { markdownSource } = useEditorContext();
  return (
    <>
      <button type="button" onClick={() => setSelectedThemeId('standard')}>
        Use default theme
      </button>
      <button type="button" onClick={() => setSelectedTransformStyle('')}>
        Use default transform
      </button>
      <button type="button" onClick={() => setCaptionMode('standard')}>
        Use default captions
      </button>
      <div
        data-testid="managed-defaults"
        data-theme={activeThemeId}
        data-transform={activeTransformStyle}
        data-caption-style={activeCaptionStyle}
        data-captions-enabled={String(activeCaptionsEnabled)}
      />
      <pre data-testid="markdown-source">{markdownSource}</pre>
    </>
  );
}

function renderPreviewControls(markdown: string) {
  render(
    <EditorProvider initialMarkdown={markdown}>
      <PreviewHarness />
    </EditorProvider>,
  );
}

function renderPreviewToolbar(markdown: string) {
  render(
    <EditorProvider initialMarkdown={markdown}>
      <PreviewToolbarHarness />
    </EditorProvider>,
  );
}

afterEach(() => {
  cleanup();
  clearThemeLibrary();
});

describe('PreviewModeSwitch', () => {
  it('labels the plain document preview as Document and the styled view as Page', () => {
    renderPreviewControls('# Hello');

    const labels = screen
      .getAllByRole('button')
      .map((button) => button.textContent)
      .filter(Boolean);

    expect(labels).toEqual([
      'Slideshow',
      'Video',
      'Page',
      'Document',
      'Dashboard',
      'Narrate',
      'Flashcards',
    ]);
    expect(screen.getByTestId('active-mode').textContent).toBe('slideshow');

    fireEvent.click(screen.getByRole('button', { name: 'Document' }));
    expect(screen.getByTestId('active-mode').textContent).toBe('page');

    fireEvent.click(screen.getByRole('button', { name: 'Page' }));
    expect(screen.getByTestId('active-mode').textContent).toBe('linear');
  });

  it('maps product-facing display-mode frontmatter to the correct renderer values', async () => {
    renderPreviewControls('---\ndisplay-mode: document\n---\n\n# Hello');

    await waitFor(() => {
      expect(screen.getByTestId('active-mode').textContent).toBe('page');
    });
    expect(screen.getByRole('button', { name: 'Document' }).getAttribute('aria-pressed')).toBe(
      'true',
    );

    cleanup();
    renderPreviewControls('---\ndisplay-mode: page\n---\n\n# Hello');

    await waitFor(() => {
      expect(screen.getByTestId('active-mode').textContent).toBe('linear');
    });
    expect(screen.getByRole('button', { name: 'Page' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('maps flashcards frontmatter and its study alias to the peer display mode', async () => {
    renderPreviewControls('---\ndisplay-mode: flashcards\n---\n\n# Hello');
    await waitFor(() => {
      expect(screen.getByTestId('active-mode').textContent).toBe('flashcards');
    });
    expect(screen.getByRole('button', { name: 'Flashcards' }).getAttribute('aria-pressed')).toBe(
      'true',
    );

    cleanup();
    renderPreviewControls('---\ndisplay-mode: study\n---\n\n# Hello');
    await waitFor(() => {
      expect(screen.getByTestId('active-mode').textContent).toBe('flashcards');
    });
  });

  it('uses the shared squisq-theme, themeId, theme fallback order', async () => {
    renderPreviewControls('---\nthemeId: bold\ntheme: cinematic\n---\n\n# Hello');

    await waitFor(() => {
      expect(screen.getByTestId('active-mode').getAttribute('data-theme-id')).toBe('bold');
    });
  });

  it('canonicalizes the stored dataDriven transform id', async () => {
    renderPreviewControls('---\nsquisq-transform: dataDriven\n---\n\n# Hello');

    await waitFor(() => {
      expect(screen.getByTestId('active-mode').getAttribute('data-transform-style')).toBe(
        'data-driven',
      );
    });
  });

  it('restores the Headings and features summary from document frontmatter', async () => {
    renderPreviewControls('---\nsquisq-transform: headings-and-features\n---\n\n# Hello');
    await waitFor(() => {
      expect(screen.getByTestId('active-mode').getAttribute('data-transform-style')).toBe(
        'headings-and-features',
      );
    });
  });

  it('copies a selected browser-library theme into the document atomically', async () => {
    saveLibraryTheme(
      compileTheme({
        id: 'library-theme',
        name: 'Library Theme',
        seedColors: { primary: '#456789' },
      }),
    );
    render(
      <EditorProvider initialMarkdown="# Hello">
        <LibraryThemeHarness />
      </EditorProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Select library theme' }));

    await waitFor(() => {
      expect(screen.getByTestId('active-theme-name').textContent).toBe('Library Theme');
      const source = screen.getByTestId('markdown-source').textContent ?? '';
      expect(source).toContain('squisq-theme: library-theme');
      expect(source).toContain('squisq-custom-themes:');
      expect(source).toContain('library-theme');
    });
  });
});

describe('preview settings of a read-only document', () => {
  const themed = (id: string, name: string) =>
    compileTheme({ id, name }, { base: resolveTheme('bold') });

  function ReadOnlyProbe() {
    const s = usePreviewSettings();
    const { markdownSource } = useEditorContext();
    const actions: [string, () => void][] = [
      ['library theme', () => s.setSelectedThemeId('custom-library')],
      ['default theme', () => s.setSelectedThemeId('')],
      ['transform', () => s.setSelectedTransformStyle('minimal')],
      ['captions', () => s.setCaptionMode('social')],
      ['pip', () => s.setPipShape('wide')],
      ['cover', () => s.setCoverSlideEnabled(false)],
      ['delete theme', () => s.deleteCustomTheme('custom-own')],
      ['save theme', () => s.themeDesigner?.onSave(themed('custom-new', 'New'), 'doc')],
      ['design theme', () => s.openThemeDesigner(null)],
    ];
    return (
      <>
        {actions.map(([label, run]) => (
          <button key={label} type="button" onClick={run}>
            {label}
          </button>
        ))}
        <pre data-testid="state">
          {JSON.stringify([
            s.activeTheme.name,
            s.activeTransformStyle,
            s.activeCaptionStyle,
            s.activePipShape,
            s.activeCoverSlide,
          ])}
        </pre>
        <output>{s.themeSaveError}</output>
        <pre data-testid="markdown-source">{markdownSource}</pre>
      </>
    );
  }

  function ReadOnlyHarness() {
    const { doc } = useEditorContext();
    const { docThemes, onDocThemesChange } = useDocCustomThemes();
    return (
      <CustomThemeProvider docThemes={docThemes} onDocThemesChange={onDocThemesChange}>
        <PreviewSettingsProvider doc={doc} defaultThemeId="documentary">
          <ReadOnlyProbe />
        </PreviewSettingsProvider>
      </CustomThemeProvider>
    );
  }

  it('apply for the session and leave the document as it is', async () => {
    clearThemeLibrary();
    saveLibraryTheme(themed('custom-library', 'From library'));
    const source = setFrontmatterValues('# Doc\n', {
      [FRONTMATTER_CUSTOM_THEMES_KEY]: writeCustomThemesToFrontmatter([
        themed('custom-own', 'Own'),
      ]),
      'squisq-theme': 'custom-own',
    });
    render(
      <EditorProvider initialMarkdown={source} readOnly>
        <ReadOnlyHarness />
      </EditorProvider>,
    );
    const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
    const state = () => JSON.parse(screen.getByTestId('state').textContent!) as unknown[];
    await waitFor(() => expect(state()[0]).toBe('Own'));

    press('library theme');
    press('transform');
    press('captions');
    press('pip');
    press('cover');
    expect(state()).toEqual(['From library', 'minimal', 'social', 'wide', false]);
    press('default theme');
    expect(state()[0]).toBe('Documentary');

    press('delete theme');
    press('design theme');
    press('save theme');
    expect(screen.getByRole('status').textContent).toMatch(/read-only/);
    expect(screen.getByTestId('markdown-source').textContent).toBe(source);
    clearThemeLibrary();
  });
});

describe('preview viewport default', () => {
  it('follows a responsive host default until the user selects a format', () => {
    const renderHarness = (defaultViewportPreset: ViewportPreset) => (
      <EditorProvider initialMarkdown="# Hello">
        <ViewportHarness defaultViewportPreset={defaultViewportPreset} />
      </EditorProvider>
    );
    const { rerender } = render(renderHarness('portrait'));

    expect(screen.getByTestId('active-preset').textContent).toBe('portrait');

    fireEvent.click(screen.getByRole('button', { name: 'Choose document' }));
    expect(screen.getByTestId('active-preset').textContent).toBe('landscape');

    fireEvent.click(screen.getByRole('button', { name: 'Choose video' }));
    expect(screen.getByTestId('active-preset').textContent).toBe('portrait');

    rerender(renderHarness('landscape'));
    expect(screen.getByTestId('active-preset').textContent).toBe('landscape');

    fireEvent.click(screen.getByRole('button', { name: 'Choose square' }));
    rerender(renderHarness('portrait'));
    expect(screen.getByTestId('active-preset').textContent).toBe('square');
  });

  it.each(['constructor', '__proto__', 'nonsense'])('ignores the unknown format %s', (value) => {
    const markdown = `---\ndocument-render-as: ${value}\nsquisq-pip-position: ${value}\n---\n\n# Hello`;
    function Probe() {
      const { activePreset, activeViewport, activePipPosition } = usePreviewSettings();
      return <output>{`${activePreset} ${activeViewport.width} ${activePipPosition}`}</output>;
    }
    render(
      <EditorProvider initialMarkdown={markdown}>
        <DocSettings>
          <Probe />
        </DocSettings>
      </EditorProvider>,
    );
    expect(screen.getByRole('status').textContent).toBe('landscape 1920 bottom-right');
  });

  it('keeps the document viewport authoritative over the host default', () => {
    const doc: Doc = {
      articleId: 'test',
      duration: 0,
      blocks: [],
      audio: { segments: [] },
      frontmatter: { 'document-render-as': 'landscape' },
    };
    render(
      <EditorProvider initialMarkdown="# Hello">
        <ViewportHarness defaultViewportPreset="portrait" docOverride={doc} />
      </EditorProvider>,
    );

    expect(screen.getByTestId('active-preset').textContent).toBe('landscape');
  });
});

describe('cover-slide frontmatter', () => {
  it('writes the non-default as a boolean and removes the default value', async () => {
    render(
      <EditorProvider initialMarkdown="# Hello">
        <DocSettings>
          <CoverSlideProbe />
        </DocSettings>
      </EditorProvider>,
    );

    expect(screen.getByTestId('active-cover-slide').textContent).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Hide cover slide' }));

    await waitFor(() => {
      const source = screen.getByTestId('markdown-source').textContent ?? '';
      expect(source).toContain('squisq-cover-slide: false');
      expect(source).not.toContain('squisq-cover-slide: "false"');
    });
    expect(screen.getByTestId('active-cover-slide').textContent).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: 'Use default cover slide' }));

    await waitFor(() => {
      const source = screen.getByTestId('markdown-source').textContent ?? '';
      expect(source).not.toContain('squisq-cover-slide');
      expect(source).not.toContain('---');
    });
    expect(screen.getByTestId('active-cover-slide').textContent).toBe('true');
  });

  it('removes a legacy cover-slide override when restoring the default', async () => {
    render(
      <EditorProvider initialMarkdown={'---\ncover-slide: false\ntitle: Hello\n---\n\n# Hello'}>
        <DocSettings>
          <CoverSlideProbe />
        </DocSettings>
      </EditorProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('active-cover-slide').textContent).toBe('false');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Use default cover slide' }));

    await waitFor(() => {
      const source = screen.getByTestId('markdown-source').textContent ?? '';
      expect(source).not.toContain('cover-slide');
      expect(source).toContain('title: Hello');
    });
    expect(screen.getByTestId('active-cover-slide').textContent).toBe('true');
  });

  it('persists appearance, duration, and overlay timing with typed values', async () => {
    render(
      <EditorProvider initialMarkdown="# Hello">
        <DocSettings>
          <CoverSlideProbe />
        </DocSettings>
      </EditorProvider>,
    );

    const probe = screen.getByTestId('active-cover-slide');
    expect(probe.getAttribute('data-template')).toBe('cover');
    expect(probe.getAttribute('data-duration')).toBe('2');
    expect(probe.getAttribute('data-playback')).toBe('preroll');

    fireEvent.click(screen.getByRole('button', { name: 'Use section header cover' }));
    await waitFor(() =>
      expect(screen.getByTestId('markdown-source').textContent ?? '').toContain(
        'squisq-cover-template: sectionHeader',
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use longer cover' }));
    await waitFor(() =>
      expect(screen.getByTestId('markdown-source').textContent ?? '').toContain(
        'squisq-cover-duration: 4.5',
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Play video underneath' }));

    await waitFor(() => {
      const source = screen.getByTestId('markdown-source').textContent ?? '';
      expect(source).toContain('squisq-cover-template: sectionHeader');
      expect(source).toContain('squisq-cover-duration: 4.5');
      expect(source).toContain('squisq-cover-playback: overlay');
    });
    expect(probe.getAttribute('data-template')).toBe('sectionHeader');
    expect(probe.getAttribute('data-duration')).toBe('4.5');
    expect(probe.getAttribute('data-playback')).toBe('overlay');
  });
});

describe('video-loop frontmatter', () => {
  it('persists enabled looping and removes the default disabled value', async () => {
    render(
      <EditorProvider initialMarkdown="# Hello">
        <DocSettings>
          <VideoLoopProbe />
        </DocSettings>
      </EditorProvider>,
    );

    expect(screen.getByTestId('active-video-loop').textContent).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Enable video loop' }));

    await waitFor(() => {
      const source = screen.getByTestId('markdown-source').textContent ?? '';
      expect(source).toContain('squisq-video-loop: true');
      expect(source).not.toContain('squisq-video-loop: "true"');
    });
    expect(screen.getByTestId('active-video-loop').textContent).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Disable video loop' }));

    await waitFor(() => {
      const source = screen.getByTestId('markdown-source').textContent ?? '';
      expect(source).not.toContain('squisq-video-loop');
      expect(source).not.toContain('---');
    });
    expect(screen.getByTestId('active-video-loop').textContent).toBe('false');
  });
});

describe('PIP shape frontmatter', () => {
  it('persists wide and removes square because square is the compatibility default', async () => {
    render(
      <EditorProvider initialMarkdown="# Hello">
        <DocSettings>
          <PipShapeProbe />
        </DocSettings>
      </EditorProvider>,
    );

    expect(screen.getByTestId('active-pip-shape').textContent).toBe('square');
    fireEvent.click(screen.getByRole('button', { name: 'Use wide PIP' }));

    await waitFor(() => {
      const source = screen.getByTestId('markdown-source').textContent ?? '';
      expect(source).toContain('squisq-pip-shape: wide');
    });
    expect(screen.getByTestId('active-pip-shape').textContent).toBe('wide');

    fireEvent.click(screen.getByRole('button', { name: 'Use default square PIP' }));

    await waitFor(() => {
      const source = screen.getByTestId('markdown-source').textContent ?? '';
      expect(source).not.toContain('squisq-pip-shape');
      expect(source).not.toContain('---');
    });
    expect(screen.getByTestId('active-pip-shape').textContent).toBe('square');
  });
});

describe('managed preview-setting defaults', () => {
  it('removes default theme, transform, and caption values plus their legacy aliases', async () => {
    const markdown = `---
squisq-theme: documentary
themeId: bold
theme: cinematic
squisq-transform: documentary
transform-style: magazine
squisq-captions: social
caption-style: off
title: Hello
---

# Hello`;
    render(
      <EditorProvider initialMarkdown={markdown}>
        <DocSettings>
          <ManagedDefaultsProbe />
        </DocSettings>
      </EditorProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Use default theme' }));
    await waitFor(() => {
      const source = screen.getByTestId('markdown-source').textContent ?? '';
      expect(source).not.toMatch(/^(?:squisq-theme|themeId|theme):/m);
    });
    expect(screen.getByTestId('managed-defaults').getAttribute('data-theme')).toBe('standard');

    fireEvent.click(screen.getByRole('button', { name: 'Use default transform' }));
    await waitFor(() => {
      const source = screen.getByTestId('markdown-source').textContent ?? '';
      expect(source).not.toMatch(/^(?:squisq-transform|transform-style):/m);
    });
    expect(screen.getByTestId('managed-defaults').getAttribute('data-transform')).toBe('');

    fireEvent.click(screen.getByRole('button', { name: 'Use default captions' }));
    await waitFor(() => {
      const source = screen.getByTestId('markdown-source').textContent ?? '';
      expect(source).not.toMatch(/^(?:squisq-captions|caption-style):/m);
      expect(source).toContain('title: Hello');
    });
    const defaults = screen.getByTestId('managed-defaults');
    expect(defaults.getAttribute('data-caption-style')).toBe('standard');
    expect(defaults.getAttribute('data-captions-enabled')).toBe('true');
  });
});

describe('PreviewToolbarControls', () => {
  it('can render the Video control set without changing the active Use mode', () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    class ResizeObserverStub implements ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }

    globalThis.ResizeObserver = ResizeObserverStub;
    try {
      render(
        <EditorProvider initialMarkdown="# Hello">
          <PreviewToolbarHarness displayMode="video" showMode />
        </EditorProvider>,
      );

      expect(screen.getByTestId('active-mode').textContent).toBe('slideshow');
      expect(screen.getAllByText('Theme:').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Captions:').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Loop').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Cover slide').length).toBeGreaterThan(0);
    } finally {
      if (originalResizeObserver) {
        globalThis.ResizeObserver = originalResizeObserver;
      } else {
        Reflect.deleteProperty(globalThis, 'ResizeObserver');
      }
    }
  });

  it('previews the managed cover inside the cover-slide menu', async () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    class ResizeObserverStub implements ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }

    globalThis.ResizeObserver = ResizeObserverStub;
    try {
      // The zero-width jsdom toolbar folds every control into the overflow
      // probe, so locate the trigger by class rather than accessible role.
      renderPreviewToolbar('# Hello');
      fireEvent.click(document.querySelector('.squisq-cover-slide-trigger')!);
      await waitFor(() => {
        expect(
          document.querySelector('.squisq-cover-slide-preview-frame .block-svg'),
        ).not.toBeNull();
      });
      expect(document.querySelector('.squisq-cover-slide-preview-empty')).toBeNull();

      cleanup();

      // Without a level-1 heading there is no generated cover; the menu
      // explains how to get one instead of showing an empty thumbnail.
      renderPreviewToolbar('No heading here, just prose.');
      fireEvent.click(document.querySelector('.squisq-cover-slide-trigger')!);
      await waitFor(() => {
        expect(document.querySelector('.squisq-cover-slide-preview-empty')).not.toBeNull();
      });
      expect(document.querySelector('.squisq-cover-slide-preview-frame')).toBeNull();
    } finally {
      if (originalResizeObserver) {
        globalThis.ResizeObserver = originalResizeObserver;
      } else {
        Reflect.deleteProperty(globalThis, 'ResizeObserver');
      }
    }
  });

  it('shows Loop only in Video mode', () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    class ResizeObserverStub implements ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }

    globalThis.ResizeObserver = ResizeObserverStub;
    try {
      renderPreviewToolbar('# Hello');
      expect(screen.queryByText('Loop')).toBeNull();

      cleanup();
      renderPreviewToolbar('---\ndisplay-mode: video\n---\n\n# Hello');
      expect(screen.getAllByText('Loop').length).toBeGreaterThan(0);
    } finally {
      if (originalResizeObserver) {
        globalThis.ResizeObserver = originalResizeObserver;
      } else {
        Reflect.deleteProperty(globalThis, 'ResizeObserver');
      }
    }
  });

  it('shows Captions in Video mode but not in the hand-stepped Slideshow', () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    class ResizeObserverStub implements ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }

    globalThis.ResizeObserver = ResizeObserverStub;
    try {
      // The player shows no timed captions while slides are stepped by hand,
      // so a Slideshow captions toggle would do nothing visible.
      renderPreviewToolbar('# Hello');
      expect(screen.queryByText('Captions:')).toBeNull();

      cleanup();
      renderPreviewToolbar('---\ndisplay-mode: video\n---\n\n# Hello');
      expect(screen.getAllByText('Captions:').length).toBeGreaterThan(0);
    } finally {
      if (originalResizeObserver) {
        globalThis.ResizeObserver = originalResizeObserver;
      } else {
        Reflect.deleteProperty(globalThis, 'ResizeObserver');
      }
    }
  });

  it('leaves choosing a summary style to Edit › Summaries', () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    class ResizeObserverStub implements ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }

    globalThis.ResizeObserver = ResizeObserverStub;
    try {
      renderPreviewToolbar('---\nsquisq-transform: minimal\n---\n\n# Hello');

      expect(screen.queryByText('Summarize:')).toBeNull();
      expect(screen.queryByRole('combobox', { name: 'Summarize' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Summarization designer' })).toBeNull();
      expect(screen.queryByText('Transform:')).toBeNull();
      expect(document.querySelector('[role="group"][aria-label="Display mode"]')).toBeNull();
      expect(document.querySelector('[role="group"][aria-label="Aspect ratio"]')).not.toBeNull();
    } finally {
      if (originalResizeObserver) {
        globalThis.ResizeObserver = originalResizeObserver;
      } else {
        Reflect.deleteProperty(globalThis, 'ResizeObserver');
      }
    }
  });

  it('hides the aspect-ratio and captions controls in Page (linear) mode', () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    class ResizeObserverStub implements ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }

    globalThis.ResizeObserver = ResizeObserverStub;
    try {
      // Frontmatter `display-mode: page` resolves to the internal 'linear'
      // display mode (the styled Page view).
      renderPreviewToolbar('---\ndisplay-mode: page\n---\n\n# Hello');

      // Page is a variable-height HTML rendition: aspect ratio and captions
      // do not apply there.
      expect(document.querySelector('[role="group"][aria-label="Aspect ratio"]')).toBeNull();
      expect(screen.queryByText('Captions:')).toBeNull();
      // Theme and Cover stay live.
      expect(screen.getAllByText('Theme:').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Cover slide').length).toBeGreaterThan(0);
    } finally {
      if (originalResizeObserver) {
        globalThis.ResizeObserver = originalResizeObserver;
      } else {
        Reflect.deleteProperty(globalThis, 'ResizeObserver');
      }
    }
  });

  it('keeps the overflow popover inside the left viewport edge', async () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
    const originalClientWidth = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'clientWidth',
    );

    class ResizeObserverStub implements ResizeObserver {
      readonly callback: ResizeObserverCallback;

      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }

      observe() {
        this.callback([], this);
      }

      unobserve() {}

      disconnect() {}
    }

    const offsetWidth = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(220);
    globalThis.ResizeObserver = ResizeObserverStub;
    HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
      if (this.getAttribute('aria-label') === 'More preview settings') {
        return new DOMRect(6, 20, 28, 28);
      }
      if (this.classList.contains('squisq-preview-control')) {
        return new DOMRect(0, 0, 100, 24);
      }
      return new DOMRect(0, 0, 0, 0);
    };
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return this.classList.contains('squisq-preview-controls') ? 40 : 0;
      },
    });

    try {
      renderPreviewToolbar('# Hello');

      fireEvent.click(await screen.findByRole('button', { name: 'More preview settings' }));

      await waitFor(() => {
        const popover = document.querySelector<HTMLElement>('.squisq-preview-controls-popover');
        expect(popover).not.toBeNull();
        const left = window.innerWidth - parseFloat(popover!.style.right) - 220;
        expect(left).toBe(8);
      });
    } finally {
      offsetWidth.mockRestore();
      if (originalResizeObserver) {
        globalThis.ResizeObserver = originalResizeObserver;
      } else {
        Reflect.deleteProperty(globalThis, 'ResizeObserver');
      }
      HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
      if (originalClientWidth) {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
      }
    }
  });

  it('keeps the overflow popover open while its portaled cover menu and export modal are used', async () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    const originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;
    const originalClientWidth = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'clientWidth',
    );

    class ResizeObserverStub implements ResizeObserver {
      readonly callback: ResizeObserverCallback;

      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }

      observe() {
        this.callback([], this);
      }

      unobserve() {}

      disconnect() {}
    }

    // A 40px toolbar pushes every control, including Cover slide, into the
    // overflow popover.
    globalThis.ResizeObserver = ResizeObserverStub;
    HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect() {
      if (this.classList.contains('squisq-preview-control')) {
        return new DOMRect(0, 0, 100, 24);
      }
      return new DOMRect(0, 0, 0, 0);
    };
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return this.classList.contains('squisq-preview-controls') ? 40 : 0;
      },
    });

    // Presses must go through mousedown, which is what the outside-click
    // handlers listen for, before the click/change that acts on the control.
    const press = (element: HTMLElement) => {
      fireEvent.mouseDown(element);
      fireEvent.click(element);
    };

    try {
      renderPreviewToolbar('# Hello');

      press(await screen.findByRole('button', { name: 'More preview settings' }));
      const overflow = await waitFor(() => {
        const popover = document.querySelector<HTMLElement>('.squisq-preview-controls-popover');
        expect(popover).not.toBeNull();
        return popover!;
      });

      press(within(overflow).getByRole('button', { name: 'Cover slide settings' }));
      const coverMenu = await screen.findByRole('dialog', { name: 'Cover slide settings' });
      expect(overflow.contains(coverMenu)).toBe(false);

      press(within(coverMenu).getByRole('radio', { name: /Play underneath/ }));
      expect(document.querySelector('.squisq-preview-controls-popover')).not.toBeNull();
      expect(
        within(
          screen.getByRole('dialog', { name: 'Cover slide settings' }),
        ).getByRole<HTMLInputElement>('radio', { name: /Play underneath/ }).checked,
      ).toBe(true);

      press(screen.getByRole('button', { name: 'Export cover as image…' }));
      const exportModal = await screen.findByRole('dialog', { name: 'Export cover slide' });
      fireEvent.mouseDown(within(exportModal).getByRole('spinbutton', { name: 'Image width' }));
      expect(exportModal.isConnected).toBe(true);
      expect(document.querySelector('.squisq-preview-controls-popover')).not.toBeNull();

      press(within(exportModal).getByRole('button', { name: 'Close cover image export' }));
      await waitFor(() => expect(exportModal.isConnected).toBe(false));

      // A genuine outside press still dismisses the overflow.
      fireEvent.mouseDown(document.body);
      await waitFor(() =>
        expect(document.querySelector('.squisq-preview-controls-popover')).toBeNull(),
      );
    } finally {
      if (originalResizeObserver) {
        globalThis.ResizeObserver = originalResizeObserver;
      } else {
        Reflect.deleteProperty(globalThis, 'ResizeObserver');
      }
      HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
      if (originalClientWidth) {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
      }
    }
  });
});

describe('PreviewToolbarControls popovers', () => {
  const rects: Record<string, DOMRect> = {};

  // A 40px toolbar folds every control into the overflow popover.
  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const rect = rects[this.getAttribute('aria-label') ?? ''];
      if (rect) return rect;
      return new DOMRect(0, 0, this.classList.contains('squisq-preview-control') ? 100 : 0, 24);
    });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(40);
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(320);
    vi.stubGlobal('innerWidth', 800);
    vi.stubGlobal('innerHeight', 500);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const key of Object.keys(rects)) delete rects[key];
  });

  const overflow = () => document.querySelector<HTMLElement>('.squisq-preview-controls-popover');
  const openOverflow = () =>
    fireEvent.click(screen.getByRole('button', { name: 'More preview settings' }));
  const openCover = () =>
    fireEvent.click(within(overflow()!).getByRole('button', { name: 'Cover slide settings' }));
  const coverMenu = () => screen.queryByRole('dialog', { name: 'Cover slide settings' });

  it('caps the overflow popover and the cover menu at the room below them, and scrolls', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(930);
    rects['More preview settings'] = new DOMRect(700, 60, 28, 28);
    rects['Cover slide settings'] = new DOMRect(600, 100, 100, 24);
    renderPreviewToolbar('# Hello');

    const box = ({ style }: HTMLElement) => [style.top, style.maxHeight, style.overflowY];

    openOverflow();
    expect(box(overflow()!)).toEqual(['92px', '400px', 'auto']);
    openCover();
    expect(box(coverMenu()!)).toEqual(['128px', '364px', 'auto']);
  });

  it('closes the overflow popover on Escape, after the menu opened from it', () => {
    renderPreviewToolbar('# Hello');
    openOverflow();
    openCover();

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(coverMenu()).toBeNull();
    expect(overflow()).not.toBeNull();

    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(overflow()).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'More preview settings' }),
    );
  });

  it('leaves Escape in the export dialog to that dialog', async () => {
    renderPreviewToolbar('# Hello');
    openOverflow();
    openCover();
    fireEvent.click(screen.getByRole('button', { name: 'Export cover as image…' }));
    const dialog = await screen.findByRole('dialog', { name: 'Export cover slide' });

    fireEvent.keyDown(within(dialog).getByRole('spinbutton', { name: 'Image width' }), {
      key: 'Escape',
    });
    expect(dialog.isConnected).toBe(false);
    expect(overflow()).not.toBeNull();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(overflow()).toBeNull();
  });

  it.each([
    ['page', ['Theme', 'Edit theme', 'Cover slide settings']],
    ['document', ['Theme', 'Edit theme']],
    ['narrate', ['Theme', 'Edit theme']],
    ['flashcards', ['Theme', 'Edit theme']],
  ])('offers only the settings that change the %s view', (mode, expected) => {
    renderPreviewToolbar(`---\ndisplay-mode: ${mode}\n---\n\n# Hello`);
    openOverflow();
    const controls = overflow()!.querySelectorAll('.squisq-preview-control [aria-label]');
    expect([...controls].map((el) => el.getAttribute('aria-label'))).toEqual(expected);
  });
});

describe('Use modes in the View menu', () => {
  it('lists the Use modes in the View menu and selects a mode without a toolbar radio group', () => {
    render(
      <EditorProvider initialMarkdown="# Hello" initialView="wysiwyg" allowRecording={false}>
        <UseTabHarness />
      </EditorProvider>,
    );

    expect(screen.queryByRole('tab')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'View: Write' }));

    const menu = within(screen.getByRole('menu', { name: 'View' })).getByRole('group', {
      name: 'Use',
    });
    expect(
      within(menu)
        .getAllByRole('menuitemradio')
        .map((item) => item.querySelector('.squisq-view-mode-menu-label')?.textContent),
    ).toEqual(['Slideshow', 'Video', 'Page', 'Document', 'Dashboard', 'Narrate', 'Flashcards']);
    const slideshowItem = within(menu).getByRole('menuitemradio', { name: 'Slideshow' });
    expect(slideshowItem.getAttribute('aria-checked')).toBe('true');
    expect(within(slideshowItem).getByText('Present designed slides one at a time.')).toBeTruthy();

    fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'Document' }));
    expect(screen.getByTestId('active-mode').textContent).toBe('page');
    expect(screen.getByTestId('active-view').textContent).toBe('preview');
    expect(screen.getByRole('button', { name: 'View: Document' })).toBeTruthy();
    expect(screen.queryByRole('menu', { name: 'View' })).toBeNull();
  });
});

/**
 * Regression coverage for the custom-theme write path.
 *
 * The bug: saving a theme (or copying a library theme into the doc) REPLACES
 * the whole `squisq-custom-themes` / `squisq-custom-templates` frontmatter
 * key, but derived the list it merged into from the parsed `Doc` — which is
 * 150ms debounced and is set to `null` outright whenever the source fails to
 * parse. Either way the merge base collapsed to `[]`, so the write erased
 * every OTHER custom theme and template in the document.
 *
 * `doc={null}` below is exactly the state EditorContext lands in on a parse
 * failure, and is also what the provider sees during the debounce window
 * right after a frontmatter write. The fix reads the merge base back out of
 * the live markdown source instead.
 */
describe('custom-theme writes merge onto the live source', () => {
  const keeperTheme = compileTheme({
    id: 'keeper',
    name: 'Keeper',
    seedColors: { primary: '#112233' },
  });
  const keeperTemplate: CustomTemplateDefinition = {
    name: 'keeper-layout',
    label: 'Keeper Layout',
    viewport: { width: 1920, height: 1080 },
    layers: [],
  };

  /** A document that already carries one custom theme and one custom template. */
  const populatedMarkdown = setFrontmatterValues('# Hello', {
    [FRONTMATTER_CUSTOM_THEMES_KEY]: writeCustomThemesToFrontmatter([keeperTheme]) ?? null,
    [FRONTMATTER_CUSTOM_TEMPLATES_KEY]: writeCustomTemplatesToFrontmatter([keeperTemplate]) ?? null,
  });

  function SaveProbe({
    theme,
    templates,
  }: {
    theme: Theme;
    templates?: CustomTemplateDefinition[];
  }) {
    const s = usePreviewSettings();
    const { markdownSource } = useEditorContext();
    return (
      <>
        <button type="button" onClick={() => s.openThemeDesigner(null)}>
          Open designer
        </button>
        <button type="button" onClick={() => s.themeDesigner?.onSave(theme, 'doc', { templates })}>
          Save designed theme
        </button>
        <button type="button" onClick={() => s.themeDesigner?.onSave(theme, 'library')}>
          Save theme to library
        </button>
        <button type="button" onClick={() => s.setSelectedThemeId('library-theme')}>
          Select library theme
        </button>
        <div data-testid="designer-open">{String(s.themeDesigner !== null)}</div>
        <div data-testid="theme-save-error">{s.themeSaveError ?? ''}</div>
        <pre data-testid="markdown-source">{markdownSource}</pre>
      </>
    );
  }

  /**
   * Pins `doc={null}` — the post-parse-failure / pre-debounce state whose
   * empty derived lists were the whole bug.
   */
  function StaleDocHarness({
    theme,
    templates,
    markdown,
  }: {
    theme: Theme;
    templates?: CustomTemplateDefinition[];
    markdown: string;
  }) {
    return (
      <EditorProvider initialMarkdown={markdown}>
        <CustomThemeProvider docThemes={[]} onDocThemesChange={() => {}}>
          <PreviewSettingsProvider doc={null}>
            <SaveProbe theme={theme} templates={templates} />
          </PreviewSettingsProvider>
        </CustomThemeProvider>
      </EditorProvider>
    );
  }

  it('opens the designer in its dock and closes it again', async () => {
    const theme = compileTheme({ id: 'mine', name: 'Mine', seedColors: { primary: '#445566' } });
    render(
      <EditorProvider initialMarkdown="# Hello">
        <CustomThemeProvider docThemes={[]} onDocThemesChange={() => {}}>
          <PreviewSettingsProvider doc={null}>
            <SaveProbe theme={theme} />
            <ThemeDesignerDock />
          </PreviewSettingsProvider>
        </CustomThemeProvider>
      </EditorProvider>,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open designer' }));
    const designer = await screen.findByRole('dialog', { name: 'Design custom theme' });
    fireEvent.click(within(designer).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('preserves other custom themes and templates when the parsed doc is null/stale', async () => {
    const fresh = compileTheme({ id: 'fresh', name: 'Fresh', seedColors: { primary: '#445566' } });
    render(<StaleDocHarness theme={fresh} markdown={populatedMarkdown} />);

    fireEvent.click(screen.getByRole('button', { name: 'Open designer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save designed theme' }));

    await waitFor(() => {
      const source = screen.getByTestId('markdown-source').textContent ?? '';
      // The new theme landed...
      expect(source).toContain('"fresh"');
      expect(source).toContain('squisq-theme: fresh');
      // ...without taking the pre-existing theme or template with it.
      expect(source).toContain('"keeper"');
      expect(source).toContain('keeper-layout');
    });
    expect(screen.getByTestId('theme-save-error').textContent).toBe('');
  });

  it('preserves other custom themes when copying a library theme into a stale doc', async () => {
    saveLibraryTheme(
      compileTheme({
        id: 'library-theme',
        name: 'Library Theme',
        seedColors: { primary: '#456789' },
      }),
    );
    const fresh = compileTheme({ id: 'fresh', name: 'Fresh' });
    render(<StaleDocHarness theme={fresh} markdown={populatedMarkdown} />);

    fireEvent.click(screen.getByRole('button', { name: 'Select library theme' }));

    await waitFor(() => {
      const source = screen.getByTestId('markdown-source').textContent ?? '';
      expect(source).toContain('squisq-theme: library-theme');
      expect(source).toContain('"library-theme"');
      // The doc's own theme survives the copy.
      expect(source).toContain('"keeper"');
    });
  });

  it('keeps custom themes and templates it cannot read', async () => {
    const brokenTheme = '"broken-theme":{"id":"broken-theme","colors":{"primary":"#112233"}}';
    const markdown =
      `---\n${FRONTMATTER_CUSTOM_THEMES_KEY}: {${brokenTheme}}\n` +
      `${FRONTMATTER_CUSTOM_TEMPLATES_KEY}: {"broken-layout": oops}\n---\n\n# Hello\n`;
    const fresh = compileTheme({ id: 'fresh', name: 'Fresh', seedColors: { primary: '#445566' } });
    render(<StaleDocHarness theme={fresh} templates={[keeperTemplate]} markdown={markdown} />);

    fireEvent.click(screen.getByRole('button', { name: 'Open designer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save designed theme' }));

    const source = screen.getByTestId('markdown-source').textContent ?? '';
    expect(source).toContain(`${FRONTMATTER_CUSTOM_THEMES_KEY}: {${brokenTheme},"fresh":{`);
    expect(source).toContain(
      `${FRONTMATTER_CUSTOM_TEMPLATES_KEY}: {"unreadable":"{\\"broken-layout\\": oops}","keeper-layout":{`,
    );
    expect(source).toContain('squisq-theme: fresh');
  });

  it('keeps the designer open and says why when the browser refuses a library save', () => {
    const fresh = compileTheme({ id: 'fresh', name: 'Fresh' });
    render(<StaleDocHarness theme={fresh} markdown={populatedMarkdown} />);
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Open designer' }));
      fireEvent.click(screen.getByRole('button', { name: 'Save theme to library' }));
    } finally {
      setItem.mockRestore();
    }
    expect(screen.getByTestId('theme-save-error').textContent).toContain('full or blocked');
    expect(screen.getByTestId('designer-open').textContent).toBe('true');
  });

  it('aborts the save (rather than writing a destructive default) when the source cannot be read', async () => {
    // 200 nested blockquotes blows core's maxDepth parse limit, so
    // parseMarkdown throws — the same condition that drives EditorContext's
    // doc to null. The merge base is unknowable, so nothing may be written.
    const unreadable = `${populatedMarkdown}\n\n${'> '.repeat(200)}too deep`;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const fresh = compileTheme({ id: 'fresh', name: 'Fresh' });
      render(<StaleDocHarness theme={fresh} markdown={unreadable} />);

      fireEvent.click(screen.getByRole('button', { name: 'Open designer' }));
      fireEvent.click(screen.getByRole('button', { name: 'Save designed theme' }));

      await waitFor(() => {
        expect(screen.getByTestId('theme-save-error').textContent).toContain('Could not read');
      });
      const source = screen.getByTestId('markdown-source').textContent ?? '';
      // Nothing written at all — crucially, the existing theme/template are
      // untouched rather than replaced by a `[fresh]`-only list.
      expect(source).toContain('"keeper"');
      expect(source).toContain('keeper-layout');
      expect(source).not.toContain('"fresh"');
      expect(errors).toHaveBeenCalled();
    } finally {
      errors.mockRestore();
    }
  });
});

describe('Narrate mode gating', () => {
  function renderWithNarrateGate(markdown: string, allowNarrate: boolean) {
    render(
      <EditorProvider initialMarkdown={markdown} allowNarrate={allowNarrate}>
        <PreviewHarness />
      </EditorProvider>,
    );
  }

  it('selects narrate from the switch and resolves teleprompter frontmatter aliases', async () => {
    renderPreviewControls('# Hello');
    fireEvent.click(screen.getByRole('button', { name: 'Narrate' }));
    expect(screen.getByTestId('active-mode').textContent).toBe('narrate');

    cleanup();
    renderPreviewControls('---\ndisplay-mode: teleprompter\n---\n\n# Hello');
    await waitFor(() => {
      expect(screen.getByTestId('active-mode').textContent).toBe('narrate');
    });
    expect(screen.getByRole('button', { name: 'Narrate' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('allowNarrate=false hides the button and clamps frontmatter-forced narrate to video', async () => {
    renderWithNarrateGate('---\ndisplay-mode: narrate\n---\n\n# Hello', false);

    expect(screen.queryByRole('button', { name: 'Narrate' })).toBeNull();
    // Give the frontmatter parse a tick, then confirm the clamp held.
    await waitFor(() => {
      expect(screen.getByTestId('active-mode').textContent).toBe('video');
    });
  });

  it('allowNarrate=true (default) honors frontmatter narrate', async () => {
    renderWithNarrateGate('---\ndisplay-mode: narrate\n---\n\n# Hello', true);
    await waitFor(() => {
      expect(screen.getByTestId('active-mode').textContent).toBe('narrate');
    });
  });
});

describe('dashboard mode', () => {
  function renderDashboardHarness(markdown: string) {
    render(
      <EditorProvider initialMarkdown={markdown}>
        <DocSettings>
          <DashboardProbe />
        </DocSettings>
      </EditorProvider>,
    );
  }

  it('maps display-mode: dashboard (and the dash alias) frontmatter', async () => {
    renderPreviewControls('---\ndisplay-mode: dashboard\n---\n\n# Hello');
    await waitFor(() => {
      expect(screen.getByTestId('active-mode').textContent).toBe('dashboard');
    });
    expect(screen.getByRole('button', { name: 'Dashboard' }).getAttribute('aria-pressed')).toBe(
      'true',
    );

    cleanup();
    renderPreviewControls('---\ndisplay-mode: dash\n---\n\n# Hello');
    await waitFor(() => {
      expect(screen.getByTestId('active-mode').textContent).toBe('dashboard');
    });
  });

  it('defaults to auto layout with the title band on', () => {
    renderDashboardHarness('# Hello');
    const probe = screen.getByTestId('active-dashboard');
    expect(probe.getAttribute('data-layout')).toBe('auto');
    expect(probe.getAttribute('data-title')).toBe('true');
  });

  it('persists a cell-style selection and drops it when back on basic', async () => {
    renderDashboardHarness('# Hello');
    expect(screen.getByTestId('active-dashboard').getAttribute('data-style')).toBe('basic');

    fireEvent.click(screen.getByRole('button', { name: 'Choose card style' }));
    await waitFor(() => {
      expect(screen.getByTestId('markdown-source').textContent).toContain(
        'squisq-dashboard-style: card',
      );
      expect(screen.getByTestId('active-dashboard').getAttribute('data-style')).toBe('card');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Choose basic style' }));
    await waitFor(() => {
      expect(screen.getByTestId('markdown-source').textContent).not.toContain(
        'squisq-dashboard-style',
      );
    });
  });

  it('reads the persisted cell style from frontmatter', async () => {
    renderDashboardHarness('---\nsquisq-dashboard-style: panel\n---\n\n# Hello');
    await waitFor(() => {
      expect(screen.getByTestId('active-dashboard').getAttribute('data-style')).toBe('panel');
    });
  });

  it('reads the persisted layout and title from frontmatter', async () => {
    renderDashboardHarness(
      '---\nsquisq-dashboard-layout: grid-3x2\nsquisq-dashboard-title: false\n---\n\n# Hello',
    );
    await waitFor(() => {
      const probe = screen.getByTestId('active-dashboard');
      expect(probe.getAttribute('data-layout')).toBe('grid-3x2');
      expect(probe.getAttribute('data-title')).toBe('false');
    });
  });

  it('persists a layout selection to frontmatter and removes it when back on auto', async () => {
    renderDashboardHarness('# Hello');

    fireEvent.click(screen.getByRole('button', { name: 'Choose grid layout' }));
    await waitFor(() => {
      expect(screen.getByTestId('markdown-source').textContent).toContain(
        'squisq-dashboard-layout: grid-2x2',
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Choose auto layout' }));
    await waitFor(() => {
      expect(screen.getByTestId('markdown-source').textContent).not.toContain(
        'squisq-dashboard-layout',
      );
    });
  });

  it('persists the title toggle and omits the default-on state', async () => {
    renderDashboardHarness('# Hello');

    fireEvent.click(screen.getByRole('button', { name: 'Hide dashboard title' }));
    await waitFor(() => {
      expect(screen.getByTestId('markdown-source').textContent).toContain(
        'squisq-dashboard-title: false',
      );
    });

    fireEvent.click(screen.getByRole('button', { name: 'Show dashboard title' }));
    await waitFor(() => {
      expect(screen.getByTestId('markdown-source').textContent).not.toContain(
        'squisq-dashboard-title',
      );
    });
  });

  it('lists doc custom layouts ahead of the built-ins', async () => {
    renderDashboardHarness(
      '---\nsquisq-dashboard-layouts: {"kpi-wall":{"lb":"KPI Wall","ce":{"ls":[{"x":"0%","y":"0%","wd":"100%","hg":"100%"}]}}}\n---\n\n# Hello',
    );
    await waitFor(() => {
      const probe = screen.getByTestId('active-dashboard');
      expect(probe.textContent?.startsWith('kpi-wall,')).toBe(true);
      expect(probe.getAttribute('data-custom-options')).toBe('kpi-wall');
    });
  });

  it('shows the dashboard control set (layout + export, no captions/loop/cover)', async () => {
    const originalResizeObserver = globalThis.ResizeObserver;
    class ResizeObserverStub implements ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }

    globalThis.ResizeObserver = ResizeObserverStub;
    try {
      render(
        <EditorProvider initialMarkdown={'---\ndisplay-mode: dashboard\n---\n\n# Hello'}>
          <PreviewToolbarHarness showMode />
        </EditorProvider>,
      );
      await waitFor(() => {
        expect(screen.getByTestId('active-mode').textContent).toBe('dashboard');
      });
      // The hidden measurement probe renders every applicable control, so
      // queryAll sees each control at least once regardless of overflow.
      expect(screen.getAllByLabelText('Dashboard layout').length).toBeGreaterThan(0);
      expect(screen.getAllByLabelText('Dashboard cell style').length).toBeGreaterThan(0);
      expect(screen.getAllByLabelText('Export dashboard as image').length).toBeGreaterThan(0);
      expect(screen.queryByText('Captions:')).toBeNull();
      expect(screen.queryByText('Loop')).toBeNull();
      expect(document.querySelector('.squisq-cover-slide-trigger')).toBeNull();
    } finally {
      if (originalResizeObserver) {
        globalThis.ResizeObserver = originalResizeObserver;
      } else {
        Reflect.deleteProperty(globalThis, 'ResizeObserver');
      }
    }
  });
});
