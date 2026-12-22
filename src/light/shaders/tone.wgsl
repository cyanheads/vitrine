// Scene-linear to display. Highlights roll off toward `peak`, which is 1 on a
// standard display and higher where the canvas can exceed SDR white.
fn tone(x: vec3f) -> vec3f {
  let raw = max(x, vec3f(0.0));
  // A toe: faint overlapping light sinks back into the dark, and what is bright
  // stands clear of it.
  let level = dot(raw, LUMA);
  let c = raw * level / (level + 0.03);
  let luma = dot(c, LUMA);
  let mapped = F.peak * luma * (1.0 + luma * 0.12) / (F.peak + luma * 1.05);
  let kept = c * (mapped / max(luma, 1e-5));
  let each = F.peak * c / (F.peak + c);
  // Keep hue in the mids, let the very brightest caustics burn toward white.
  return mix(kept, each, smoothstep(0.15, 1.6, luma) * 0.75 + 0.1);
}

fn encode(x: vec3f) -> vec3f {
  let c = max(x, vec3f(0.0));
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c < vec3f(0.0031308));
}
