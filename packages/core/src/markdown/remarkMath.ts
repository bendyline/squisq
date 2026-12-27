/**
 * TeX math in Markdown: `$inline$` and `$$` blocks. Does what `remark-math` 6
 * does, from the same two packages that it is made of.
 *
 * `remark-math` is not a dependency because it brings KaTeX to everyone who
 * installs squisq, in a version range (`^0.16`) that has no fix for
 * GHSA-238p-pmpm-9mq7. Only the HTML compiler of `micromark-extension-math`
 * uses KaTeX, and squisq never compiles math to HTML. So that package is a
 * devDependency: the build bundles its tokenizer and leaves the compiler out
 * (`katex` is external in tsup.config.ts, and tests/published checks that
 * nothing refers to it).
 */

import { mathFromMarkdown, mathToMarkdown } from 'mdast-util-math';
import { math } from 'micromark-extension-math';
import type { Processor } from 'unified';

export function remarkMath(this: Processor): void {
  const data = this.data();
  (data.micromarkExtensions ??= []).push(math());
  (data.fromMarkdownExtensions ??= []).push(mathFromMarkdown());
  (data.toMarkdownExtensions ??= []).push(mathToMarkdown());
}
