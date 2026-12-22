<div align="center">
  <h1>vitrine</h1>
  <p><b>Draw with a star: the line is molten glass that cools, wakes up, and sings when light passes through it.</b></p>
  <p><a href="https://vitrine.caseyjhand.com/"><strong>Open the case at vitrine.caseyjhand.com ↗</strong></a></p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/version-0.2.0-2f6b60?style=flat-square)](./CHANGELOG.md) [![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/) [![WebGPU](https://img.shields.io/badge/WebGPU-WGSL-005A9C?style=flat-square)](https://www.w3.org/TR/webgpu/) [![Bun](https://img.shields.io/badge/Bun-1.4-000000?style=flat-square&logo=bun&logoColor=white)](https://bun.sh/)

</div>

> [!NOTE]
> **Developer note:** Vitrine is an experiment in Claude Opus 5.6's one-shot ability. From one open-ended prompt asking for the most "magical", futuristic-feeling visual a browser can show, Claude chose the idea and built the whole piece (the light tracer and its shaders, the swimming glass, synthesized sound, interface, tests and docs) in about half an hour, with no human edits or feedback. That build is tagged [`v0.1.0`](https://github.com/cyanheads/vitrine/tree/v0.1.0). Later versions build on it.

---

![The word vitrine in glowing glass, throwing rainbows across a dark case from the star above it](./public/og.jpg)

| A beam through a triangle                                                                                  | A lit case                                                                                                    | A lens, just broken                                                                                      |
| :--------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------- |
| ![A narrow beam entering a glass triangle and leaving it as violet, red and blue](./docs/images/prism.jpg) | ![A spiral, a disc, a heart, an eel and pearls around a star, throwing coloured light](./docs/images/lit.jpg) | ![Shards of a glass disc scattering blue, green and amber light around a star](./docs/images/broken.jpg) |

## What you can do

| Action                    | Mouse                           | Touch                                  | Keys                                 |
| :------------------------ | :------------------------------ | :------------------------------------- | :----------------------------------- |
| Carry the star            | Move                            | Drag the star, or two fingers anywhere | Arrows                               |
| Draw a line or a loop     | Press and draw                  | Draw                                   | `Space`, steer, `Space` (or hold it) |
| Make a pearl              | Click                           | Tap                                    | `Space` twice                        |
| Play a piece              | Run the star along it           | Run the star along it                  | Run the star along it                |
| Move a piece              | Drag it                         | Drag it                                | `Space` on it, steer, `Space`        |
| Put a piece out           | Throw it, or let go at the edge | Throw it, or let go at the edge        | Let go at the edge                   |
| Break a piece             | Double-click                    | Double-tap                             | `B`                                  |
| Go to the next piece      |                                 |                                        | `N`                                  |
| Narrow or widen the light | Scroll                          | Pinch                                  | `+` and `-`                          |
| Abandon a line            |                                 |                                        | `Esc`                                |
| Sound on or off           | Button                          | Button                                 | `M`                                  |

An open line becomes a rod that swims, tail first drawn, head last. A loop becomes a filled lens: a triangle is a prism, a heart is a heart. Broken glass gathers and melts back together. Rest the star on a piece and the card names it and lists the notes it sings. **Copy link** packs the whole case into the URL, and it opens as the same creatures.

## How it works

- **The light is traced, not painted.** Each frame follows up to 80,000 spectral rays through refraction, total reflection, Fresnel splitting and absorption, and draws their paths as additive lines. Violet bends more than red, so rainbows appear where glass would put them.
- **Rays only go where glass is.** A 1D shadow map around the star gives its direct light analytically, and tells the tracer which directions found glass. Every ray is spent on those.
- **Drawings are soft bodies.** A piece is pulled toward the shape it was drawn as, a wave runs down it, and drag is stronger sideways than lengthwise. Swimming comes from those three.
- **The shape is the score.** Pitch follows the height of the line in drawing order, size sets the register, and loudness is the light the GPU has just counted entering that piece. Everyone shares one slowly turning chord.
- **Molten glass is a lamp.** While a line is hot it emits its own rays, which light and refract through everything else.

[docs/design.md](./docs/design.md) covers the frame, pass by pass, and the reasons behind the choices.

## Run it

Needs [Bun](https://bun.sh/) and a browser with WebGPU: current Chrome, Edge, Safari or Firefox.

```bash
bun install
bun run dev      # http://127.0.0.1:5190
```

`bun run build` puts the whole piece in one file, `dist/index.html`. It makes no requests, so it can be opened straight from disk.

| Command                  | What it does                                                                                   |
| :----------------------- | :--------------------------------------------------------------------------------------------- |
| `bun run dev`            | Dev server with hot reload                                                                     |
| `bun run build`          | The page, its sharing image and icon, and Cloudflare's `_headers`, in `dist/`                  |
| `bun run preview`        | Serves `dist/` through the local Workers runtime at 127.0.0.1:5191, response headers included  |
| `bun run deploy`         | Runs the gate, builds, and uploads `dist/` to vitrine.caseyjhand.com                           |
| `bun run check`          | Types, lint, tests, changelog                                                                  |
| `bun run shoot [scene…]` | Plays scripted sessions in headless Chrome and saves stills to `stills/`; needs the dev server |

## Hosting

The site is a Cloudflare Worker with static assets and no script, configured in [wrangler.jsonc](./wrangler.jsonc). The page allows no requests and no code but its own: the build hashes the inline script and stylesheet into the Content Security Policy, so rebuild after any edit. Pushing to GitHub does not update the site; `bun run deploy` does, and needs `CLOUDFLARE_API_TOKEN` in the environment with permission to edit Workers scripts.

## Project structure

| Path         | Purpose                                                                  |
| :----------- | :----------------------------------------------------------------------- |
| `src/world/` | Simulation: strokes, creatures, shards, the title, links. No DOM, no GPU |
| `src/light/` | WebGPU renderer, spectrum, quality tiers, WGSL in `shaders/`             |
| `src/sound/` | Harmony, phrasing and Web Audio synthesis                                |
| `src/ui/`    | Pointer, touch and keyboard input, the card, styles                      |
| `scripts/`   | Build, capture harness and its scenes, changelog index                   |
| `public/`    | Sharing image and home-screen icon, copied into the build as they are    |
| `tests/`     | Vitest, mirroring `src/`                                                 |
