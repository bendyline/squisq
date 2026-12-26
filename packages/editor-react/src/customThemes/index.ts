/**
 * Public exports for the custom-theme designer + runtime — the theme analog
 * of `customTemplates/index.ts`.
 *
 *   - `<CustomThemeProvider>` wraps the editor so the picker and dialog can
 *     read/write doc + library theme lists.
 *   - `<CustomThemeDialog>` is the docked, non-modal designer opened from the
 *     ThemePicker's "+ Create custom theme" affordance. Only its types are
 *     here: `PreviewControls` loads it the first time it opens.
 *   - the `*LibraryTheme` helpers back the browser-local theme library.
 */

export {
  CustomThemeProvider,
  useCustomThemes,
  type CustomThemeContextValue,
  type CustomThemeProviderProps,
} from './CustomThemeContext';
export { saveLibraryTheme, clearThemeLibrary } from './customThemeLibrary';
export { useDocCustomThemes, type DocCustomThemes } from './useDocCustomThemes';
export type { ThemeSaveTarget, ThemeSaveExtras } from './CustomThemeDialog';
export {
  ImportThemeSection,
  type ImportThemeSectionProps,
  type ImportedThemeResult,
} from './ImportThemeSection';
export { draftPatchFromImportedTheme } from './themeDraft';
