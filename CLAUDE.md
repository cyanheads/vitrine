# vitrine

**Visibility:** public
**GitHub Issues:** yes — run `gh issue list` before starting; file what you don't fix
**Releases:** yes — version bump, dated changelog, annotated tag, GitHub Release
**Gate:** `bun run check`
**Ships to:** vitrine.caseyjhand.com, with `bun run deploy`

An interactive browser piece: the visitor draws molten glass with a star, the glass cools into swimming creatures, and the star's traced light refracts through them and makes them sing. TypeScript and WGSL on WebGPU and Web Audio, built with Vite into one HTML file. No backend: it is live at https://vitrine.caseyjhand.com/ as a Cloudflare Worker with static assets and no script.

**Orientation:** this file is the behavioral layer. `README.md` has the controls, commands and directory map. `docs/design.md` has the render passes and the decisions with their reasons; read it before changing how anything looks or moves.

## Stack & gate

Bun, Vite, TypeScript strict with erasable syntax only, Biome, Vitest. The gate is `bun run check` (types, lint, tests, changelog index). There is no CI workflow; the gate runs locally.

## The rules that matter

- **`src/world/` stays pure.** No DOM, GPU or audio in it: it takes intent and `dt`, and returns a `Moment` to render and `WorldEvent`s to hear. The tests and any motion tuning depend on running it headless.
- **Struct layouts are written twice.** `Frame` and `Shape` in `src/light/shaders/frame.wgsl` must match `uploadFrame` and `uploadBodies` in `src/light/renderer.ts`, word for word. A mismatch renders garbage without an error.
- **Outlines wind outward.** Filled bodies need `signedArea(points) > 0`, or their normals point inward and light refracts backwards.
- **A shape is an identity.** Name, tint, voice and pace all come from a hash of the snapped outline. Changing `GRID_STEPS`, `shapeStroke` or the hash renames every creature in every link already shared; a change to the packed format in `src/world/link.ts` bumps `VERSION`.
- **`starRays` in `src/light/quality.ts` is a multiple of `BUNDLE` in `trace.wgsl`.**
- **The site's security policy allows no requests and only the two inline blocks the build hashed.** `scripts/build.ts` writes it into `dist/_headers`. An inline `style=` attribute, `innerHTML` with styles, a worker or worklet from a blob, WASM or any fetch would be refused on the live site while working in dev. Check such a change with `bun run build`, `bun run preview` and `bun run shoot --url http://127.0.0.1:5191/ title`.
- **Never set `no-transform` in `Cache-Control`.** It stops Cloudflare compressing the page.
- **Look at it.** A change to a shader, motion or the card is not done until its scenes have been captured and viewed. Measure frame pacing with `bun run shoot pace` on its own, never beside other scenes: they share the GPU.

## Looking at it

`bun run dev`, then `bun run shoot <scene…>` in another shell. Scenes live in `scripts/scenes.ts`; separate processes can shoot different scenes at once. `sound` reports levels instead of a picture, `link` checks a packed case reopens as the same creatures, `unsupported` shows the page without WebGPU. `--url` points a scene at the built file (`file://…/dist/index.html`), the local preview or the live site; only `title` and `og` work there, because the other scenes use the dev-only `window.vitrine`. Set `CHROME_PATH` if Chrome is not in `/Applications`.

Headless Chrome reports a standard-range display, so the extended-range path (`HDR_PEAK`, `rgba16float` canvas) can only be judged on a real HDR screen.

## Triggers

| When the ask is                                 | Do this                                                                                                                                                                                 |
| :---------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "make it brighter / more colourful / less grey" | `VIVID` and `ground` in `lay.wgsl`, `BENT_GAIN` in `trace.wgsl`, `STAR_FLUX` in `renderer.ts`. How loudly light makes pieces sing is held by the `*_HEARD` constants beside `BENT_GAIN` |
| "they swim too fast / slow"                     | `THRUST` and the `DRAG_*` constants in `src/world/creature.ts`                                                                                                                          |
| "change the chords / sound"                     | `CHORDS` in `src/sound/harmony.ts`; timbre in `glass.ts`, phrasing in `phrasing.ts`, levels and reverb in `room.ts`, which event makes which sound in `choir.ts`                        |
| "release it" / "deploy it"                      | Below                                                                                                                                                                                   |

## Commit, release and deploy

Commit and push verified work to `main` as it lands, after `bun run check`. A push does not touch the site.

Release a batch that changes what visitors see, hear or do: bump `version` in `package.json` and the README badge, add `changelog/<minor>.x/<version>.md`, run `bun run changelog:build`, commit as `chore(release): <version> — <theme>`, then an annotated tag `v<version>` and a GitHub Release from the tag.

Deploy from the release commit with `bun run deploy` (uses `CLOUDFLARE_API_TOKEN` from the shell). Then compare the live page with `dist/index.html` (Cloudflare adds two scripts before `</body>`, which the policy refuses), and run `bun run shoot --url https://vitrine.caseyjhand.com/ title`. Cloudflare challenges automated requests except `GET` and `HEAD` on `/` and `/index.html`, so link previews and `curl` get the page. If the title or the look has changed, retake `public/og.jpg` with `bun run shoot og` first.

This repository is public. Keep credentials, hosting-account settings and local paths out of tracked files.
