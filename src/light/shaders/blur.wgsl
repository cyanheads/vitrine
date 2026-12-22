// Dual-filter blur pyramid: feeds the bloom and the light glass reflects.
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var linearClamp: sampler;
@group(0) @binding(3) var wide: texture_2d<f32>;

fn tap(t: texture_2d<f32>, uv: vec2f) -> vec3f {
  return textureSampleLevel(t, linearClamp, uv, 0.0).rgb;
}

@fragment
fn down(s: Screen) -> @location(0) vec4f {
  let h = 0.5 / vec2f(textureDimensions(source));
  var c = tap(source, s.uv) * 4.0;
  c += tap(source, s.uv + h * vec2f(-2.0, -2.0)) + tap(source, s.uv + h * vec2f(2.0, -2.0));
  c += tap(source, s.uv + h * vec2f(-2.0, 2.0)) + tap(source, s.uv + h * vec2f(2.0, 2.0));
  return vec4f(c / 8.0, 1.0);
}

@fragment
fn up(s: Screen) -> @location(0) vec4f {
  let h = 0.5 / vec2f(textureDimensions(wide));
  var c = tap(wide, s.uv + h * vec2f(-2.0, 0.0)) + tap(wide, s.uv + h * vec2f(2.0, 0.0));
  c += tap(wide, s.uv + h * vec2f(0.0, -2.0)) + tap(wide, s.uv + h * vec2f(0.0, 2.0));
  c += 2.0 * (tap(wide, s.uv + h * vec2f(-1.0, -1.0)) + tap(wide, s.uv + h * vec2f(1.0, -1.0)));
  c += 2.0 * (tap(wide, s.uv + h * vec2f(-1.0, 1.0)) + tap(wide, s.uv + h * vec2f(1.0, 1.0)));
  return vec4f(mix(tap(source, s.uv), c / 12.0, 0.62), 1.0);
}
