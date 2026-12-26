/**
 * Current Theme schema version. Nothing migrates a theme: `validateTheme` rejects
 * any other version, so a bump alone drops every saved custom theme.
 */
export const THEME_SCHEMA_VERSION = '1' as const;
