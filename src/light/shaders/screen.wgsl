struct Screen {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

@vertex
fn screen(@builtin(vertex_index) v: u32) -> Screen {
  let uv = vec2f(f32((v << 1u) & 2u), f32(v & 2u));
  return Screen(vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0), uv);
}
