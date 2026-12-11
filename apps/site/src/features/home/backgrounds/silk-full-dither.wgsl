// Static silk + full Bayer dither background for `.home-features`.
// Spatial values are CSS pixels measured from the top-left of `.home-features`.
struct Params {
  origin: vec2f,
  size: vec2f,
  area: vec2f,
  contentWidth: f32,
  exposure: f32,
  seams: array<vec4f, 2>,
}

@group(0) @binding(0) var<uniform> params: Params;

const CANVAS = vec3f(0.0392, 0.0392, 0.0431); // --canvas #0a0a0b
const CELL = 3.0;
const WHITE = 0.17;
const GAMMA = 0.5;

fn seam(i: i32) -> f32 {
  return params.seams[i / 4][i % 4];
}

// Meets the flat canvas at both the hero and closing seams.
fn endFade(y: f32, span: f32) -> f32 {
  return smoothstep(0.0, span, y) * smoothstep(0.0, span, params.area.y - y);
}

// 1 in outer gutters and chapter seams, `floorValue` behind content-column text.
fn calm(p: vec2f, floorValue: f32) -> f32 {
  let half = params.contentWidth * 0.5;
  let column = 1.0 - smoothstep(half - 190.0, half + 150.0, abs(p.x - params.area.x * 0.5));
  var gap = 0.0;
  for (var i = 0; i < 8; i++) {
    let s = seam(i);
    if (s < 0.0) { continue; }
    gap = max(gap, smoothstep(s - 300.0, s - 90.0, p.y) * (1.0 - smoothstep(s - 30.0, s + 190.0, p.y)));
  }
  return mix(1.0, mix(floorValue, 1.0, gap), column);
}

fn bayer2(a: vec2f) -> f32 {
  let b = floor(a);
  return fract(b.x / 2.0 + b.y * b.y * 0.75);
}

fn bayer8(cell: vec2f) -> f32 {
  // Wrap before bayer2 squares y so tall renders retain the quarter steps.
  let a = vec2f(vec2u(cell) % vec2u(8u));
  return (bayer2(0.25 * a) * 0.25 + bayer2(0.5 * a)) * 0.25 + bayer2(a) + 0.0078125;
}

fn height(p: vec2f) -> f32 {
  var q = p / 780.0;
  q += 0.34 * vec2f(sin(q.y * 1.55 + 0.6), sin(q.x * 1.25 + q.y * 0.45 + 2.1));
  q += 0.13 * vec2f(sin(q.y * 3.1 + q.x * 1.2 + 1.3), cos(q.x * 2.4 - q.y * 1.1));
  let along = q.x * 0.86 - q.y * 0.62;
  let broad = sin(along * 4.3 + 0.8 * sin(q.y * 1.3));
  let pleat = 0.5 + 0.5 * sin(q.y * 1.7 + q.x * 0.8 + 0.4);
  let fine = sin(along * 10.4 + 1.6 * sin(q.x * 1.1 + q.y * 0.8) + 1.0);
  let crease = cos(along * 7.1 + 1.1 * sin(q.y * 1.1 + 2.0));
  return broad * 0.6 + fine * 0.2 * pleat + crease * crease * 0.16 * (1.0 - pleat);
}

@fragment fn fs_main(@location(0) uv: vec2f) -> @location(0) vec4f {
  let cell = floor((params.origin + uv * params.size) / CELL);
  let p = (cell + 0.5) * CELL;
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

  var pool = 0.0;
  for (var i = 0; i < 8; i++) {
    let s = seam(i);
    if (s < 0.0) { continue; }
    let x = select(0.2, 0.84, i % 2 == 0) * params.area.x;
    let d = (p - vec2f(x, s)) / vec2f(820.0, 560.0);
    pool += exp(-dot(d, d));
  }
  pool = mix(0.32, 1.0, clamp(pool, 0.0, 1.0));
  let hueShift = 0.5 + 0.5 * sin(h * 1.9 + p.y / 900.0 + p.x / 1300.0);
  let tint = mix(vec3f(0.27, 0.45, 0.62), vec3f(0.40, 0.40, 0.60), hueShift);

  var color = vec3f(0.028, 0.032, 0.042) * diffuse * diffuse;
  color += tint * sheen * 0.15;
  color += mix(tint, vec3f(0.73, 0.86, 0.94), 0.35) * glint * 0.1;
  color += vec3f(0.12, 0.22, 0.34) * back * 0.11;
  color *= pool * calm(p, 0.6) * endFade(p.y, 460.0) * params.exposure;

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
