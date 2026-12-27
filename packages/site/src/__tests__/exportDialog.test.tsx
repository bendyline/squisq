import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';

import { resolveTheme, type Theme } from '@bendyline/squisq/schemas';
import { MemoryContentContainer, type ContentContainer } from '@bendyline/squisq/storage';
import type { DiagramPictureOptions } from '@bendyline/squisq-react/diagram-pictures';
import { ExportConfigModal } from '../ExportConfigModal';

const seen = vi.hoisted(() => ({
  preview: null as { container?: unknown; theme?: { id: string } } | null,
  pictures: [] as Array<DiagramPictureOptions | undefined>,
}));

vi.mock('@bendyline/squisq-editor-react', () => ({
  buildPreviewDoc: () => {
    throw new Error('not used here');
  },
  PlainHtmlPreview: (props: { container?: unknown; theme?: { id: string } }) => {
    seen.preview = props;
    return null;
  },
}));

// jsdom has no canvas to draw on.
vi.mock('@bendyline/squisq-react/diagram-pictures', () => ({
  createDiagramPictureRenderer: (options?: DiagramPictureOptions) => async () => {
    seen.pictures.push(options);
    const png = atob(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    );
    return { data: Uint8Array.from(png, (char) => char.charCodeAt(0)), width: 1, height: 1 };
  },
}));

const CHART =
  '# Sales\n\n## Regions {[barChart]}\n\n| Region | Total |\n| - | -: |\n| North | 12 |\n| South | 8 |\n';

describe('the export dialog', () => {
  beforeEach(() => {
    seen.preview = null;
    seen.pictures = [];
    URL.createObjectURL = vi.fn(() => 'blob:export');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  /** Export `source` and return the picture settings its chart was drawn with. */
  async function chartLook(format: string, themeId: string, source = CHART) {
    seen.pictures = [];
    const onClose = vi.fn();
    render(<ExportConfigModal currentSource={source} mediaProvider={null} onClose={onClose} />);
    fireEvent.change(screen.getByLabelText('Format'), { target: { value: format } });
    if (format === 'html') fireEvent.click(screen.getByRole('button', { name: 'Plain' }));
    fireEvent.change(screen.getByLabelText('Theme'), { target: { value: themeId } });
    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
    cleanup();
    expect(seen.pictures).toHaveLength(1);
    const { theme, background } = seen.pictures[0] ?? {};
    return { theme: theme?.id, background };
  }
  const look = (theme: Theme, background = theme.colors.background) => ({
    theme: theme.id,
    background,
  });

  it('draws charts in the theme of the page they go on', async () => {
    const cinematic = resolveTheme('cinematic');
    const light = resolveTheme('morning-light');
    expect(await chartLook('html', 'cinematic')).toEqual(look(cinematic));
    expect(await chartLook('html', '')).toEqual({});
    const own = `---\nsquisq-theme: morning-light\n---\n\n${CHART}`;
    expect(await chartLook('html', '', own)).toEqual(look(light));
    expect(seen.preview?.theme?.id).toBe('morning-light');

    // Word paints a light theme's page color and PDF pages stay white. Both turn a
    // dark theme over onto white paper.
    expect(await chartLook('docx', 'morning-light')).toEqual(look(light));
    expect(await chartLook('pdf', 'morning-light')).toEqual(look(light, '#ffffff'));
    expect(await chartLook('docx', 'cinematic')).toEqual({});
    expect(await chartLook('pdf', 'cinematic')).toEqual({});
  });

  it('previews a plain page with the workspace’s data files', () => {
    const container: ContentContainer = new MemoryContentContainer();
    render(
      <ExportConfigModal
        currentSource={CHART}
        mediaProvider={null}
        workspaceContainer={container}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Plain' }));
    expect(seen.preview?.container).toBe(container);
  });
});
