# vitrine

An interactive browser piece: the visitor draws molten glass with a star, the glass cools into swimming creatures, and the star's traced light refracts through them and makes them sing. TypeScript and WGSL on WebGPU and Web Audio, built with Vite into one HTML file. No server and no backend.

**Orientation:** this file is the behavioral layer. `README.md` has the controls, commands and directory map. `docs/design.md` has the render passes and the decisions with their reasons; read it before changing how anything looks or moves.

## Stack & gate

Bun, Vite, TypeScript strict with erasable syntax only, Biome, Vitest. The gate is `bun run check` (types, lint, tests, changelog index). There is no CI workflow; the gate runs locally.

## The rules that matter

- **`src/world/` stays pure.** No DOM, GPU or audio in it: it takes intent and `dt`, and returns a `Moment` to render and `WorldEvent`s to hear. The tests and any motion tuning depend on running it headless.
- **Struct layouts are written twice.** `Frame` and `Shape` in `src/light/shaders/frame.wgsl` must match `uploadFrame` and `uploadBodies` in `src/light/renderer.ts`, word for word. A mismatch renders garbage without an error.
- **Outlines wind outward.** Filled bodies need `signedArea(points) > 0`, or their normals point inward and light refracts backwards.
- **A shape is an identity.** Name, tint, voice and pace all come from a hash of the snapped outline. Changing `GRID_STEPS`, `shapeStroke` or the hash renames every creature in every link already shared; a change to the packed format in `src/world/link.ts` bumps `VERSION`.
- **`starRays` in `src/light/quality.ts` is a multiple of `BUNDLE` in `trace.wgsl`.**
- **Look at it.** A change to a shader, motion or the card is not done until its scenes have been captured and viewed. Measure frame pacing with `bun run shoot pace` on its own, never beside other scenes: they share the GPU.

## Looking at it

`bun run dev`, then `bun run shoot <scene…>` in another shell. Scenes live in `scripts/scenes.ts`; separate processes can shoot different scenes at once. `sound` reports levels instead of a picture, `link` checks a packed case reopens as the same creatures, `unsupported` shows the page without WebGPU. `--url file://…/dist/index.html` checks the built file (only `title` works there: the other scenes use the dev-only `window.vitrine`). Set `CHROME_PATH` if Chrome is not in `/Applications`.

Headless Chrome reports a standard-range display, so the extended-range path (`HDR_PEAK`, `rgba16float` canvas) can only be judged on a real HDR screen.

## Triggers

| When the ask is                                 | Do this                                                                              |
| :---------------------------------------------- | :----------------------------------------------------------------------------------- |
| "make it brighter / more colourful / less grey" | `BENT_GAIN` in `trace.wgsl`, `vivid` in `compose.wgsl`, `STAR_FLUX` in `renderer.ts` |
| "they swim too fast / slow"                     | `THRUST` and the `DRAG_*` constants in `src/world/creature.ts`                       |
| "change the chords / sound"                     | `CHORDS` in `src/sound/harmony.ts`; timbre in `src/sound/choir.ts`                   |
| "release it"                                    | Below                                                                                |

## Commit and release

Private repo. Commit and push verified work to `main` as it lands, after `bun run check`. Release a batch that changes what visitors see, hear or do: bump `version` in `package.json` and the README badge, add `changelog/<minor>.x/<version>.md`, run `bun run changelog:build`, commit as `chore(release): <version> — <theme>`, then an annotated tag `v<version>` and a GitHub Release from the tag. The piece is not deployed anywhere, and making the repo or the piece public is the owner's call.
