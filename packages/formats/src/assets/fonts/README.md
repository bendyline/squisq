# Fonts the exporters embed

These font files ship in the package as files (the build copies them to
`dist/fonts`), never as base64 in JavaScript. `../fontFiles.ts` loads each one
on first use from `new URL('./fonts/…', import.meta.url)`: bundlers copy the
files into the app that uses this package, and Node reads them from disk. Base64
was a third larger, and its random-looking text read to credential scanners as
leaked keys. The formats build fails if a font URL in the built code names no
file in `dist/fonts` (`scripts/dist-fonts.mjs`).

## Font Awesome desktop fonts

`fa-brands-400.otf`, `fa-regular-400.otf` and `fa-solid-900.otf` are the Font
Awesome Free 7.3.1 desktop fonts (`Font Awesome 7 Brands-Regular-400.otf`,
`Font Awesome 7 Free-Regular-400.otf` and `Font Awesome 7 Free-Solid-900.otf`
upstream), unmodified and renamed to URL-safe names. They embed inline Markdown
icons in portable document exports, under the SIL Open Font License 1.1; the
package build includes Font Awesome's license metadata in the generated notices.

Source: <https://github.com/FortAwesome/Font-Awesome/tree/7.3.1/otfs>

## DejaVu Sans (PDF Unicode fallback)

PDF export draws text the 14 standard PDF fonts cannot encode with DejaVu Sans,
DejaVu Sans Bold and DejaVu Sans Mono (`DejaVuSans.ttf`, `DejaVuSans-Bold.ttf`,
`DejaVuSansMono.ttf`), unmodified from the pinned `dejavu-fonts-ttf`
devDependency. The formats build copies that package's license (Bitstream Vera
and DejaVu) into the generated notices.

## Noto Emoji, Noto Sans SC, Noto Sans KR (PDF emoji and CJK fallback)

What DejaVu cannot draw, PDF export draws with monochrome Noto Emoji (emoji,
including ZWJ sequences, flags and keycaps), Noto Sans SC (Chinese, and the kana
and kanji Japanese needs) and Noto Sans KR (Korean), all Regular weight
(`NotoEmoji-Regular.ttf`, `NotoSansSC-Regular.ttf`, `NotoSansKR-Regular.ttf`).
They come unmodified from the pinned `@expo-google-fonts/noto-emoji`,
`@expo-google-fonts/noto-sans-sc` and `@expo-google-fonts/noto-sans-kr`
devDependencies, under the SIL Open Font License 1.1, which the formats build
copies into the generated notices. Each loads only for a document with text in
its scripts: they are about 0.9, 10.6 and 6.2 MB.

Google's builds of these fonts leave glyph data unpadded, which
`@pdf-lib/fontkit`'s subsetter mishandles; `../../pdf/fontkitSubset.ts` pads
each subset glyph so they embed intact.

## Tinos (the serif of paged documents)

`Tinos-Regular.ttf`, `Tinos-Bold.ttf`, `Tinos-Italic.ttf` and `Tinos-BoldItalic.ttf` are the `serif` of a
document with paper settings, because their letters are as wide as those of Times New Roman: lines
break in the same places as in Word. They come unmodified from the pinned
`@expo-google-fonts/tinos` devDependency, under the SIL Open Font License 1.1, which the formats
build copies into the generated notices. They load only for such a document, about 0.55 MB each.

## Updating

After changing a pinned DejaVu, Noto or Tinos version, run
`node scripts/sync-bundled-fonts.mjs` from the repository root to copy the new
files here. Replace the Font Awesome files by hand, keeping their names.
