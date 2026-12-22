// The star's unobstructed light, read analytically from the 1D shadow map.
@group(0) @binding(1) var<storage, read> horizon: array<vec2f>;

@fragment
fn direct(s: Screen) -> @location(0) vec4f {
  let rel = s.uv * F.view - F.star;
  let r = length(rel);
  let dir = rel / max(r, 1e-3);
  let bin = (atan2(rel.y, rel.x) / TAU + 1.0) * f32(BINS) - 0.5;
  // Penumbra: the star has a width, so its shadows soften with distance.
  let spread = max(F.starRadius / max(r, 1.0) * f32(BINS) / TAU * 0.16, 0.5);
  var lit = 0.0;
  for (var i = -3; i <= 3; i++) {
    let k = u32(bin + f32(i) * spread + f32(BINS)) % BINS;
    lit += 1.0 - smoothstep(-0.5, 1.5, r - horizon[k].x);
  }
  let e = F.flux / (TAU * sqrt(r * r + F.starRadius * F.starRadius)) * lit / 7.0 * beam(dir);
  return vec4f(vec3f(e * 0.86 * exp(-r / 470.0)), 0.0);
}
