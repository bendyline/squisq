/**
 * Public exports for the custom-template designer + runtime.
 *
 * The host editor consumes these in two places:
 *   - `<CustomTemplateProvider>` wraps the editor so the picker and
 *     designer can read/write doc + library template lists.
 *   - `<TemplateDesigner>` is the modal Scene-backed editor opened by
 *     the picker's "New block type" card.
 */

export {
  CustomTemplateProvider,
  useCustomTemplates,
  type CustomTemplateContextValue,
  type CustomTemplateProviderProps,
} from './CustomTemplateContext';
export { TemplateDesigner, type DesignerSaveTarget } from './TemplateDesigner';
export { useDocCustomTemplates, type DocCustomTemplates } from './useDocCustomTemplates';
