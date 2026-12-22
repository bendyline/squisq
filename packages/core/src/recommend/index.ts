/**
 * Template recommendations for the editor's block template picker.
 *
 * @example
 * ```ts
 * import { parseMarkdown } from '@bendyline/squisq/markdown';
 * import { profileBlockContents, recommendTemplatesForBlock } from '@bendyline/squisq/recommend';
 *
 * const doc = parseMarkdown(blockBodySource);
 * const profile = profileBlockContents(doc.children);
 * const { recommended, rest } = recommendTemplatesForBlock(profile, ALL_TEMPLATE_NAMES);
 * ```
 */

export type {
  AutoTemplateOptions,
  BlockContentProfile,
  ProfileBlockOptions,
  RecommendationResult,
} from './templates.js';
export { pickAutoTemplate, profileBlockContents, recommendTemplatesForBlock } from './templates.js';
// What a list is a picture of: a process, a cycle, key numbers, a hierarchy…
export type { ListShape, ListShapeInput, ListShapeResult, ShapeEvidence } from './listShape.js';
export { classifyListShape, shapeIsStated, unstatedShapeFallback } from './listShape.js';
// What a body of more than one part is: a comparison, pairs, a takeaway and its evidence…
export type { BodyTemplateResult, ClassifyBodyOptions } from './bodyTemplate.js';
export { classifyBody } from './bodyTemplate.js';
