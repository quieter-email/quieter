struct Params {
  resolution: vec2f,
  grainSize: f32,
  grain: f32,
  grainShadows: f32,
  brightness: f32,
  contrast: f32,
  glow: f32,
  textShade: f32,
  focusY: vec2f,
  axis: vec2f,
  mirror: f32,
  pinch: f32,
  bend: f32,
  warp: f32,
  swell: f32,
  tintAmount: f32,
  phase: vec4f,
  count: f32,
  stopCount: f32,
  tintCount: f32,
  // offset, width, gain, where along the ribbon it is brightest
  ribbons: array<vec4f, 6>,
  // ripple phase, swell phase, tint order from the first ribbon
  ribbonPhases: array<vec4f, 6>,
  // color, position along the light
  stops: array<vec4f, 8>,
  tints: array<vec4f, 6>,
}

@group(0) @binding(0) var<uniform> params: Params;

fn hash12(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn luminance(color: vec3f) -> f32 {
  return dot(color, vec3f(0.2126, 0.7152, 0.0722));
}

fn gradient(light: f32) -> vec3f {
  var color = params.stops[0].rgb;
  for (var i = 1; i < i32(params.stopCount); i++) {
    let start = params.stops[i - 1].a;
    let end = max(params.stops[i].a, start + 0.001);
    color = mix(color, params.stops[i].rgb, clamp((light - start) / (end - start), 0.0, 1.0));
  }
  return color;
}

fn softGlow(p: vec2f, center: vec2f, radius: vec2f) -> f32 {
  let d = (p - center) / radius;
  return exp(-dot(d, d));
}

@fragment fn fs_main(@location(0) inputUv: vec2f) -> @location(0) vec4f {
  let uv = vec2f(inputUv.x, 1.0 - inputUv.y);
  let aspect = params.resolution.x / max(params.resolution.y, 1.0);
  let wide = smoothstep(0.6, 1.3, aspect);
  let center = vec2f(0.5, mix(params.focusY.x, params.focusY.y, wide));
  let p = (uv - center) * vec2f(mix(1.15, 1.7, wide), 2.1);

  // Slow, smooth bending of the whole plane keeps ribbons from reading as lines.
  let m = vec2f(p.x * params.mirror, p.y);
  let q = m + params.warp * vec2f(
    sin(m.y * 2.1 + params.phase.x) + 0.5 * sin(m.x * 1.7 - m.y * 1.1 + params.phase.y),
    sin(m.x * 1.9 + params.phase.z) + 0.5 * sin(m.y * 1.6 + m.x * 1.3 + params.phase.w),
  );
  let u = params.axis.x * q.x + params.axis.y * q.y;
  let v = params.axis.x * q.y - params.axis.y * q.x;
  let spread = mix(params.pinch, 1.0, smoothstep(-1.1, 1.0, u));
  let spine = params.bend * sin(u * 1.7 + params.phase.x);

  var dark = 1.0;
  let tintCount = max(i32(params.tintCount), 1);
  let firstTint = i32(params.ribbonPhases[0].z * f32(tintCount));
  // The small head start gives areas no ribbon reaches a defined hue.
  var tint = params.tints[firstTint % tintCount].rgb * 0.001;
  var tintWeight = 0.001;
  for (var i = 0; i < i32(params.count); i++) {
    let ribbon = params.ribbons[i];
    let phase = params.ribbonPhases[i];
    let d = v - spine - ribbon.x * spread - 0.35 * params.bend * sin(u * 2.3 + phase.x);
    let width = ribbon.y * (1.0 + params.swell * sin(u * 1.6 + phase.y));
    let along = (u - ribbon.w) / 0.75;
    let lit = ribbon.z * mix(0.18, 1.0, exp(-along * along));
    let across = d / max(width, 0.08);
    let light = lit * exp(-across * across);
    dark *= 1.0 - clamp(light, 0.0, 0.98);
    tint += params.tints[(firstTint + i) % tintCount].rgb * light;
    tintWeight += light;
  }
  var light = 1.0 - dark;
  light += params.glow * (
    softGlow(m, vec2f(0.5, -0.1), vec2f(0.9, 0.6)) + softGlow(m, vec2f(-0.6, 0.3), vec2f(0.7, 0.5))
  );
  // The hero has a navigation row along its top and copy above its center.
  let hero = step(0.51, params.focusY.y);
  let navigation = hero * (1.0 - smoothstep(0.05, 0.22, 1.0 - uv.y));
  let shade = max(softGlow(p, vec2f(0.0, 0.25 * hero), vec2f(0.72, 0.5)), navigation);
  light *= 1.0 - params.textShade * shade;
  light = pow(clamp(light * params.brightness, 0.0, 1.0), params.contrast);

  // Every pixel carries a real color: no alpha, so browsers cannot disagree on blending.
  var color = gradient(light);
  // Tints change the hue and keep the gradient's brightness. The brightest light stays clean.
  let hue = tint / tintWeight;
  let tinted = hue * luminance(color) / max(luminance(hue), 0.02);
  color = mix(color, tinted, params.tintAmount * (1.0 - 0.7 * smoothstep(0.6, 1.0, light)));

  let cell = floor(inputUv * params.resolution / max(params.grainSize, 1.0));
  let speck = hash12(cell + 17.0) + hash12(cell + 251.0) - 1.0;
  // Film grain weakens more slowly than the light, so it carries into the shadows.
  let luma = max(luminance(color), 0.002);
  color *= max(0.0, 1.0 + speck * params.grain * pow(luma, -params.grainShadows) * (1.0 - 0.3 * shade));

  return vec4f(clamp(color, vec3f(0.0), vec3f(1.0)), 1.0);
}
