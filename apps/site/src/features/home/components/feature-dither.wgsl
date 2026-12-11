// Slow silk folds quantized to four tones with an 8x8 Bayer matrix.
// The canvas holds one texel per dither cell; spatial values are CSS pixels from its top-left.
struct Params {
  grid: vec2f,
  area: vec2f,
  cell: f32,
  time: f32,
}

@group(0) @binding(0) var<uniform> params: Params;

const CANVAS = vec3f(0.0392, 0.0392, 0.0431); // --canvas #0a0a0b
const CONTENT_WIDTH = 1000.0;
const END_FADE = 460.0;
const WHITE = 0.17;
const GAMMA = 0.5;

fn bayer2(a: vec2f) -> f32 {
  let b = floor(a);
  return fract(b.x / 2.0 + b.y * b.y * 0.75);
}

fn bayer8(cell: vec2f) -> f32 {
  // Wrap before bayer2 squares y so tall canvases retain the quarter steps.
  let a = vec2f(vec2u(cell) % vec2u(8u));
  return (bayer2(0.25 * a) * 0.25 + bayer2(0.5 * a)) * 0.25 + bayer2(a) + 0.0078125;
}

fn height(p: vec2f) -> f32 {
  let t = params.time;
  var q = p / 780.0;
  q += 0.34 * vec2f(sin(q.y * 1.55 + 0.6 + t * 0.11), sin(q.x * 1.25 + q.y * 0.45 + 2.1 - t * 0.09));
  q += 0.13 * vec2f(sin(q.y * 3.1 + q.x * 1.2 + 1.3 - t * 0.17), cos(q.x * 2.4 - q.y * 1.1 + t * 0.13));
  let along = q.x * 0.86 - q.y * 0.62;
  let broad = sin(along * 4.3 + 0.8 * sin(q.y * 1.3) - t * 0.2);
  let pleat = 0.5 + 0.5 * sin(q.y * 1.7 + q.x * 0.8 + 0.4 + t * 0.07);
  let fine = sin(along * 10.4 + 1.6 * sin(q.x * 1.1 + q.y * 0.8) + 1.0 - t * 0.31);
  let crease = cos(along * 7.1 + 1.1 * sin(q.y * 1.1 + 2.0) - t * 0.24);
  return broad * 0.6 + fine * 0.2 * pleat + crease * crease * 0.16 * (1.0 - pleat);
}

@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let cell = floor(uv * params.grid);
  let p = (cell + 0.5) * params.cell;
  let e = 30.0;
  let h = height(p);
  let grad = vec2f(
    height(p + vec2f(e, 0.0)) - height(p - vec2f(e, 0.0)),
    height(p + vec2f(0.0, e)) - height(p - vec2f(0.0, e)),
  ) / (2.0 * e);
  let normal = normalize(vec3f(-grad * 235.0, 1.0));
  let key = normalize(vec3f(0.62, -0.42, 0.66));
  let rim = normalize(vec3f(-0.75, 0.2, 0.5));
  let view = vec3f(0.0, 0.0, 1.0);
  let diffuse = max(dot(normal, key), 0.0);
  let facing = max(dot(normal, normalize(key + view)), 0.0);
  let sheen = pow(facing, 9.0);
  let glint = pow(facing, 26.0);
  let back = pow(max(dot(normal, normalize(rim + view)), 0.0), 10.0);

  // A band of light meanders down the page so neither gutter stays lit throughout.
  let bandX = (0.5 + 0.34 * sin(p.y / 430.0 + params.time * 0.06)) * params.area.x;
  let bandOffset = (p.x - bandX) / (0.42 * max(params.area.x, 900.0));
  let band = mix(0.36, 1.0, exp(-bandOffset * bandOffset));
  // Quieter behind the content column, where section copy sits directly on the background.
  let halfContent = CONTENT_WIDTH * 0.5;
  let column = 1.0 - smoothstep(halfContent - 190.0, halfContent + 150.0, abs(p.x - params.area.x * 0.5));
  let ends = smoothstep(0.0, END_FADE, p.y) * smoothstep(0.0, END_FADE, params.area.y - p.y);

  let hueShift = 0.5 + 0.5 * sin(h * 1.9 + p.y / 900.0 + p.x / 1300.0);
  let tint = mix(vec3f(0.27, 0.45, 0.62), vec3f(0.40, 0.40, 0.60), hueShift);
  var color = vec3f(0.028, 0.032, 0.042) * diffuse * diffuse;
  color += tint * sheen * 0.15;
  color += mix(tint, vec3f(0.73, 0.86, 0.94), 0.35) * glint * 0.1;
  color += vec3f(0.12, 0.22, 0.34) * back * 0.11;
  color *= band * mix(1.0, 0.6, column) * ends;

  let light = dot(color, vec3f(0.2126, 0.7152, 0.0722));
  let level = clamp(pow(light / WHITE, GAMMA), 0.0, 1.0) * 3.0;
  let index = min(floor(level) + step(bayer8(cell), fract(level)), 3.0);
  let tones = array<vec3f, 4>(
    CANVAS,
    vec3f(0.063, 0.070, 0.087),
    vec3f(0.104, 0.117, 0.157),
    vec3f(0.184, 0.205, 0.286),
  );
  return vec4f(tones[i32(index)], 1.0);
}
