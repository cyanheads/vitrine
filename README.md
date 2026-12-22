<div align="center">
  <h1>vitrine</h1>
  <p><b>Draw with a star: the line is molten glass that cools, wakes up, and sings when light passes through it.</b></p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/version-0.1.0-2f6b60?style=flat-square)](./CHANGELOG.md) [![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/) [![WebGPU](https://img.shields.io/badge/WebGPU-WGSL-005A9C?style=flat-square)](https://www.w3.org/TR/webgpu/) [![Bun](https://img.shields.io/badge/Bun-1.4-000000?style=flat-square&logo=bun&logoColor=white)](https://bun.sh/)

</div>

---

![The word vitrine being written in molten glass, the first letters already cooling](./docs/images/writing.jpg)

| Star inside a lens                                                                            | A lit case                                                                               | A lens, just broken                                                         |
| :-------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------- |
| ![A violet glass disc with a star inside it, casting violet light](./docs/images/lantern.jpg) | ![A spiral, a disc, a heart and an eel throwing rainbow caustics](./docs/images/lit.jpg) | ![Shards of a glass disc scattering yellow light](./docs/images/broken.jpg) |

## What you can do

| Action                   | Result                                                                 |
| :----------------------- | :--------------------------------------------------------------------- |
| Move the pointer         | Carry the star. Its light bends through every piece of glass           |
| Press and draw a line    | A rod that swims, tail first drawn, head last                          |
| Draw a loop              | A filled lens. A triangle is a prism, a heart is a heart               |
| Tap                      | A pearl                                                                |
| Drag a piece             | Move it. Throw it at an edge and it leaves                             |
| Double-click a piece     | It breaks into flat-faced shards, then gathers and melts back together |
| Scroll, or pinch         | Narrow the star from a lamp to a beam aimed at the nearest glass       |
| Rest the star on a piece | The card names it and lists the notes it sings                         |
| Copy link                | The whole case, packed into the URL. It opens as the same creatures    |
| `M`                      | Sound on or off                                                        |

## How it works

- **The light is traced, not painted.** Each frame follows up to 120,000 spectral rays through refraction, total reflection, Fresnel splitting and absorption, and draws their paths as additive lines. Violet bends more than red, so rainbows appear where glass would put them.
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

`bun run build` writes one self-contained file, `dist/index.html`. It makes no requests, so it can be opened straight from disk.

| Command                  | What it does                                                                                   |
| :----------------------- | :--------------------------------------------------------------------------------------------- |
| `bun run dev`            | Dev server with hot reload                                                                     |
| `bun run build`          | Single-file build in `dist/`                                                                   |
| `bun run check`          | Types, lint, tests, changelog                                                                  |
| `bun run shoot [scene…]` | Plays scripted sessions in headless Chrome and saves stills to `stills/`; needs the dev server |

## Project structure

| Path         | Purpose                                                                  |
| :----------- | :----------------------------------------------------------------------- |
| `src/world/` | Simulation: strokes, creatures, shards, the title, links. No DOM, no GPU |
| `src/light/` | WebGPU renderer, spectrum, quality tiers, WGSL in `shaders/`             |
| `src/sound/` | Harmony and Web Audio synthesis                                          |
| `src/ui/`    | Pointer input, the card, styles                                          |
| `scripts/`   | Build, capture harness and its scenes, changelog index                   |
| `tests/`     | Vitest, mirroring `src/`                                                 |
