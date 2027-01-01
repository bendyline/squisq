const NON_WORD_RE = /[^\w\s-]/g;
const SPACES_RE = /[\s_]+/g;
const MULTI_HYPHEN_RE = /-+/g;
const TRIM_HYPHEN_RE = /^-|-$/g;

/**
 * Convert text to a URL-friendly slug.
 * "Getting Started & More" → "getting-started-more"
 */
export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(NON_WORD_RE, '') // Remove non-word chars (except spaces and hyphens)
      .replace(SPACES_RE, '-') // Replace spaces/underscores with hyphens
      .replace(MULTI_HYPHEN_RE, '-') // Collapse multiple hyphens
      .replace(TRIM_HYPHEN_RE, '') || // Trim leading/trailing hyphens
    'block'
  ); // Fallback for empty result
}
