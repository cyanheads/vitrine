// Temporal settling: a short exponential memory that averages ray noise and
// leaves moving caustics with a faint afterglow.
@group(0) @binding(1) var fresh: texture_2d<f32>;
@group(0) @binding(2) var held: texture_2d<f32>;

@fragment
fn settle(s: Screen) -> @location(0) vec4f {
  let at = vec2i(s.position.xy);
  // A 3x3 tent spreads each one-pixel ray over its neighbours: the hairlines go,
  // caustic edges keep their place.
  let limit = vec2i(textureDimensions(fresh)) - 1;
  var sum = vec4f(0.0);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let w = f32((2 - abs(x)) * (2 - abs(y))) / 16.0;
      sum += textureLoad(fresh, clamp(at + vec2i(x, y), vec2i(0), limit), 0) * w;
    }
  }
  return mix(textureLoad(held, at, 0), sum, F.blend);
}
