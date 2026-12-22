/**
 * @file light/scene.ts
 * What the renderer needs to know about a moment: glass, star, and heat.
 */

/** 0: open ribbon with round ends. 1: filled smooth outline. 2: filled facets. */
export type BodyKind = 0 | 1 | 2;

export interface GlassBody {
  /** Whose glass this is. Light is counted per owner, so the pieces of a broken
   * creature add up. 0 belongs to no one. */
  readonly owner: number;
  readonly kind: BodyKind;
  /** x, y, radius, heat per node. Outlines (1, 2) ignore radius and must wind so
   * that (tangent.y, -tangent.x) points outward. */
  readonly nodes: Float32Array;
  readonly count: number;
  /** Absorption per world unit for each colour channel. */
  readonly tint: readonly [number, number, number];
  /** Coloured light at one place along the body while it sings a note. */
  readonly sung: {
    readonly colour: readonly [number, number, number];
    readonly strength: number;
    readonly place: number;
  } | null;
  /** World units over which an outline's edge rounds up to its flat top. */
  readonly bevel: number;
}

export interface Moment {
  readonly bodies: readonly GlassBody[];
  readonly star: { readonly x: number; readonly y: number; readonly power: number };
  /** Unit direction of the beam; only matters when focus > 0. */
  readonly aim: { readonly x: number; readonly y: number };
  /** 0 is an even lamp; larger values narrow it to a beam. */
  readonly focus: number;
  readonly timeS: number;
  readonly dtS: number;
}

/** Light that reached each owner's glass, as a fraction of the star's output. */
export type Received = Pick<ReadonlyMap<number, number>, 'get'>;

/** Size of the visible world in world units. */
export interface View {
  readonly width: number;
  readonly height: number;
}

/** World units per side of a square with the view's area. */
const WORLD_SPAN = 1000;
/** Keeps glass at least this many CSS pixels per unit, so phones stay touchable. */
const MIN_PX_PER_UNIT = 0.78;

/** Fit the world to a viewport: constant area, except on very small screens. */
export function fitView(cssWidth: number, cssHeight: number): View {
  const scale = Math.max(Math.sqrt(cssWidth * cssHeight) / WORLD_SPAN, MIN_PX_PER_UNIT);
  return { width: cssWidth / scale, height: cssHeight / scale };
}
