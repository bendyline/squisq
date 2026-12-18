---
description: Draw badges, pins, arrows and rings over a slide's picture: placed on the picture, timed to the block, clear of captions, the same in the player and in rendered video.
---

# Annotations

An annotation is a word or mark drawn over a block's picture: a **badge** saying what the picture
is ("3D VIEW · before the 2024 restoration"), a **pin** with a few words on a place in it ("Here
until 1999"), an **arrow** from one place to another, or a **ring** round a detail. Squisq draws
them itself, in the player and in rendered video alike, so you never burn them into the picture:

- they stay sharp at any player size;
- a badge in a top corner moves below the player's caption band while captions are on;
- a point stays on its spot when a slide's shape crops the picture (a 16:9 video in a square slide);
- they can be reworded without encoding a video again, and screen readers can read them.

Annotations are block data, set in code. Markdown has no syntax for them yet.

```ts
import type { TemplateBlock } from '@bendyline/squisq/schemas';

const block = {
  id: 'route',
  template: 'videoWithCaption',
  duration: 12,
  audioSegment: 0,
  videoSrc: 'route-wide.mp4',
  videoAlt: 'Where the lighthouse stood, and where it stands',
  videoDuration: 13,
  // Points below are on this 16:9 picture, which fills the slide.
  annotationAspect: 16 / 9,
  annotations: [
    { type: 'badge', lead: '3D view', text: 'before the 2024 restoration', accent: '#e2b04a' },
    { type: 'pin', at: { x: 0.5, y: 0.5 }, text: 'Here until 1999', from: 0.3, until: 3 },
  ],
} as TemplateBlock;
```

## Kinds

| Kind    | Fields                                                                                    | Draws                                                                      |
| ------- | ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `badge` | `lead`, `text`, `corner` (`top-left` default, `top-right`, `bottom-left`, `bottom-right`) | A pill in the corner: `lead` in capitals in the accent colour, then `text` |
| `pin`   | `at`, `text`                                                                              | A dot on the place, a stem, and the words on a plate above                 |
| `arrow` | `tail`, `head`, `text`                                                                    | An arrow that draws itself from its tail over 0.8 s, words at the tail     |
| `ring`  | `at`, `radius` (a fraction of the slide's shorter side), `text`                           | A ring round the place, words above it                                     |

Every kind also takes `from` and `until` (below) and `accent`, a CSS colour; the default accent is
the theme's `highlight`. Text is set in the theme's body font, on dark glass plates.

## Where: points on the picture

A point is `{ x, y }`, fractions of the picture's width and height from its top left:
`{ x: 0.5, y: 0.5 }` is its middle. With the block's `annotationAspect` (the picture's width ÷
height) the points are on the picture as the media templates draw it, filling the slide, so they
land on the same spot of the picture whatever the slide's shape, and a point the crop cuts off is
not drawn. Without `annotationAspect` they are fractions of the slide itself.

A pin or ring can follow a place that moves across a filmed shot: give `at` a track of keys,
straight between them and held before the first and after the last:

```ts
{
  type: 'pin',
  text: 'The old site',
  at: {
    track: [
      { t: 0, x: 0.42, y: 0.55 },
      { t: 4, x: 0.61, y: 0.48 },
      { t: 5, x: 0.66, y: 0.47, visible: false }, // behind the dune from here
    ],
  },
}
```

## When: the block's clock

`from` and `until` are seconds from the block's start. An annotation fades in over 0.3 s from
`from` (and is there from the first frame without one) and fades out over the 0.5 s before
`until` (and stays to the block's end without one). A video block that starts its clip partway
(`clipStart`) still counts from the block's start.

The player runs an annotation's motion as a CSS animation while it plays, so a tracked pin moves
smoothly between clock updates; paused, captured for video, or with reduced motion, it draws the
exact state for the block's time.

## Videos made for each slide shape

A `videoWithCaption` block can carry a clip per slide orientation, for a shot filmed both wide and
tall. The one for the slide's orientation plays in place of `videoSrc`, and may bring its own
annotations and aspect, since a tall film frames a place elsewhere than the wide one:

```ts
sources: {
  portrait: {
    videoSrc: 'route-tall.mp4',
    posterSrc: 'route-tall.jpg',
    videoDuration: 13,
    aspect: 9 / 16,
    annotations: [{ type: 'pin', at: { x: 0.5, y: 0.62 }, text: 'Here until 1999', until: 3 }],
  },
},
```

Give a clip's own length as `videoDuration`. A block longer than its clip holds the clip's last
frame, in the player and in rendered video. Do not put a clip's length in `sourceDuration`: on a
template block that name is the length of the narration the block shows, and callers that time
slides by it will stretch the slide to the clip.

## Captions

The player reserves room for its standard caption band while captions are on: a badge in a top
corner stands below the band (bottom corners above it when captions sit at the bottom). Social
captions sit mid-frame and leave the corners alone. In a tall slide a top badge also stands clear
of the Shorts and Reels apps' top bar.

## What draws them

`expandDocBlocks` carries a template block's annotations (chosen for the slide's orientation) onto
the expanded block, and `BlockRenderer` draws them above every layer. They are not layers:
`materializeBlockLayers` leaves them out, so document exporters (PowerPoint, PDF, Word) do not
draw them. Core's `placeAnnotations` gives their positions and frames for a slide if you draw them
yourself, and `validateAnnotations` says what is wrong with a list.

## Related

- [Video and images](video-and-images.md) — rendering a document to video
- [Video with Caption](../../blocks/videoWithCaption.md)
