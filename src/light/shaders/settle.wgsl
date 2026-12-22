// Temporal settling: a short exponential memory that averages ray noise and
// leaves moving caustics with a faint afterglow.
@group(0) @binding(1) var fresh: texture_2d<f32>;
@group(0) @binding(2) var held: texture_2d<f32>;
@group(0) @binding(3) var linearClamp: sampler;

@fragment
fn settle(s: Screen) -> @location(0) vec4f {
  // Four samples half a pixel off centre add up to a 3x3 tent, which spreads each
  // one-pixel ray over its neighbours: the hairlines go, caustic edges stay put.
  let h = 0.5 / F.light;
  var sum = textureSampleLevel(fresh, linearClamp, s.uv + h, 0.0);
  sum += textureSampleLevel(fresh, linearClamp, s.uv - h, 0.0);
  sum += textureSampleLevel(fresh, linearClamp, s.uv + vec2f(h.x, -h.y), 0.0);
  sum += textureSampleLevel(fresh, linearClamp, s.uv + vec2f(-h.x, h.y), 0.0);
  return mix(textureLoad(held, vec2i(s.position.xy), 0), sum * 0.25, F.blend);
}
