// What surrounds a ship at real size: a quay edge, water up to the hull and out to the horizon, and a cloudy sky.
// Without it the ship looks pasted on the room: its waterline stops halfway up a wall and its ends stop at the corners.
// Everything is worked out per pixel from the true direction of view, so it has no far edge and nothing to cut off.
// The phone gives no depth, so this covers walls and furniture. The real floor stays visible round the viewer's feet.
import { Mesh, ShaderMaterial, SphereGeometry, Vector2, Vector3, Vector4 } from 'three'
import { harbourStrength } from '../core/quay.js'

const FADE = 350 // ms

const vertex = `
varying vec3 vWay;
void main() {
  vWay = (modelMatrix * vec4(position, 0.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position.z = gl_Position.w * 0.999999; // behind everything else
}`

// Ship metres: x along the ship from its middle, y up from the water, z out from its middle towards the viewer.
const fragment = `
precision highp float;
varying vec3 vWay;
uniform vec2 uFace;    // cosine and sine of the ship's heading
uniform vec3 uEye;     // the viewer
uniform vec4 uShip;    // length, half its beam, its height to the top deck, quay edge (z)
uniform float uTime, uPixel, uShow, uDim;

float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float clouds(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 7.3; a *= 0.5; }
  return v;
}
const vec3 HORIZON = vec3(0.83, 0.865, 0.865);

vec3 sky(vec3 d) {
  float up = max(d.y, 0.0);
  vec2 p = d.xz / (up + 0.16);
  float c = clouds(p * 0.9 + 3.1), fine = clouds(p * 2.3 - 1.7);
  vec3 cloud = mix(vec3(0.56, 0.59, 0.61), vec3(0.88, 0.90, 0.90), smoothstep(0.26, 0.64, c * 0.75 + fine * 0.25));
  return mix(HORIZON, cloud, smoothstep(0.0, 0.22, up));
}

// The slope of the water. Waves too fine to see at this distance are left out, so they cannot flicker.
vec2 slope(vec2 p, float foot) {
  vec2 s = vec2(0.0);
  float size = 2.8, high = 0.10;
  for (int i = 0; i < 6; i++) {
    float seen = clamp(1.4 - 2.2 * foot / size, 0.0, 1.0);
    if (seen > 0.0) {
      vec2 q = p / size + uTime * vec2(0.11, 0.17) * (1.0 + float(i) * 0.6) + float(i) * 11.0;
      float e = 0.12, n = noise(q);
      s += seen * high * vec2(noise(q + vec2(e, 0)) - n, noise(q + vec2(0, e)) - n) / e;
    }
    p = mat2(0.8, 0.6, -0.6, 0.8) * p; size *= 0.55; high *= 0.90;
  }
  return s;
}

// What the water mirrors: the ship's side in broad bands, or the sky.
vec3 mirrored(vec2 p, vec3 r) {
  r.y = max(abs(r.y), 0.01);
  vec3 above = sky(normalize(r));
  if (r.z > -0.001) return above;
  float t = (uShip.y - p.y) / r.z, x = (p.x + r.x * t) / uShip.x, y = r.y * t / uShip.z;
  if (t < 0.0) return above;
  vec3 side = mix(vec3(0.05, 0.10, 0.17), vec3(0.78, 0.81, 0.80), smoothstep(0.02, 0.06, y));
  side = mix(side, vec3(0.28, 0.33, 0.33), smoothstep(0.33, 0.40, y));
  side = mix(side, vec3(0.52, 0.58, 0.57), smoothstep(0.48, 0.56, y));
  float there = smoothstep(-0.47, -0.43, x) * (1.0 - smoothstep(0.455, 0.475, x)) * (1.0 - smoothstep(0.92, 1.05, y));
  // Ripples smear the picture, so it is never as sharp or as dark as the ship itself.
  return mix(above, mix(side, vec3(0.60, 0.66, 0.655), 0.55), there);
}

vec3 water(vec2 p, vec3 d, float far) {
  float foot = far * uPixel / max(-d.y, 0.004);
  vec2 s = slope(p, sqrt(foot * far * uPixel));
  vec3 n = normalize(vec3(-s.x, 1.0, -s.y));
  float look = max(dot(-d, n), 0.0), shine = 0.03 + 0.48 * pow(1.0 - look, 4.0);
  vec3 deep = mix(vec3(0.15, 0.37, 0.375), vec3(0.27, 0.51, 0.505), clamp(0.5 + 1.6 * (s.x + s.y), 0.0, 1.0));
  vec3 c = mix(deep, mirrored(p, reflect(d, n)), shine);
  // Darker where the hull keeps the light off the water.
  float ends = smoothstep(-0.44, -0.30, p.x / uShip.x) * (1.0 - smoothstep(0.44, 0.47, p.x / uShip.x));
  return c * (1.0 - 0.45 * ends * exp(-max(p.y - uShip.y, 0.0) / 1.6));
}

// Concrete slabs with a paler edge stone.
vec3 quay(vec2 p, float foot) {
  float in_ = p.y - uShip.w, fine = clamp(1.0 - foot * 6.0, 0.0, 1.0);
  vec3 c = vec3(0.56, 0.555, 0.535) * (0.90 + 0.12 * noise(p * 0.7) + 0.10 * fine * (noise(p * 23.0) - 0.5) + 0.05 * noise(p * 4.0));
  vec2 g = abs(fract(vec2(p.x / 3.0, in_ / 3.0)) - 0.5) * 3.0;
  float joint = max(smoothstep(1.5 - 0.02 - foot, 1.5, g.x), smoothstep(1.5 - 0.02 - foot, 1.5, g.y));
  c *= 1.0 - 0.28 * joint * clamp(0.04 / (foot + 0.02), 0.0, 1.0);
  c = mix(c, vec3(0.70, 0.695, 0.67), 1.0 - smoothstep(0.45, 0.45 + foot + 0.01, in_));
  return c * (1.0 - 0.35 * (1.0 - smoothstep(0.0, 0.05 + foot, in_)));
}

// A low, hazy shore in places, as across any harbour.
vec3 shore(vec3 d, vec3 behind) {
  float a = atan(d.x, -d.z), open = smoothstep(0.42, 0.62, noise(vec2(a * 1.7 + 4.0, 2.0)));
  float hill = open * (0.006 + 0.020 * noise(vec2(a * 9.0, 7.0)) + 0.004 * noise(vec2(a * 60.0, 3.0)));
  vec3 land = mix(vec3(0.47, 0.54, 0.52), HORIZON, 0.35 + 0.2 * noise(vec2(a * 30.0, d.y * 400.0)));
  return mix(behind, land, 1.0 - smoothstep(hill - uPixel, hill + uPixel, d.y));
}

void main() {
  vec3 w = normalize(vWay);
  vec3 d = vec3(w.x * uFace.x - w.z * uFace.y, w.y, w.x * uFace.y + w.z * uFace.x);
  float show = uShow;
  vec3 c = d.y > -uPixel ? shore(d, sky(d)) : vec3(0.0);
  if (d.y < uPixel) {
    vec3 e = vec3(d.x, min(d.y, -0.00002), d.z);
    float far = uEye.y / -e.y;
    vec2 p = uEye.xz + e.xz * far;
    float foot = far * uPixel, onQuay = smoothstep(-0.5, 0.5, (p.y - uShip.w) / max(0.01, foot / max(-e.y, 0.02)));
    vec3 ground = onQuay < 1.0 ? mix(water(p, e, far), HORIZON, 1.0 - exp(-far / 1600.0)) : vec3(0.0);
    // The quay's own shadow on the water just beyond it.
    ground *= 1.0 - 0.5 * exp(-max(uShip.w - p.y, 0.0) / 0.35);
    if (onQuay > 0.0) ground = mix(ground, quay(p, foot / max(-e.y, 0.05)), onQuay);
    c = mix(ground, c, smoothstep(-uPixel, uPixel, d.y));
    show *= smoothstep(0.7, 2.0, length(p - uEye.xz)); // the real floor near the viewer's feet
  }
  gl_FragColor = vec4(c * uDim * show, show);
}`

export class Harbour {
  constructor(parent) {
    this.parent = parent
    this.uniforms = {
      uFace: { value: new Vector2(1, 0) }, uEye: { value: new Vector3() }, uShip: { value: new Vector4() },
      uTime: { value: 0 }, uPixel: { value: 0.001 }, uShow: { value: 0 }, uDim: { value: 1 },
    }
    // Drawn after the solid parts and before the glass, and only where nothing nearer was drawn.
    this.mesh = new Mesh(new SphereGeometry(20, 48, 32), new ShaderMaterial({ vertexShader: vertex, fragmentShader: fragment, uniforms: this.uniforms, side: 1, depthWrite: false, toneMapped: false }))
    this.mesh.renderOrder = 50
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    this.still = !!globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    parent.add(this.mesh)
  }

  // on: show it, quay: the locked spot, eye: the viewer in ship metres, edge: z of the quay edge,
  // tall: the ship's height in metres, pixel: one screen pixel as an angle
  update({ on, quay, eye, edge, tall, view, pixel, dim }) {
    const now = performance.now(), step = (now - (this.last || now)) / FADE, u = this.uniforms
    this.last = now
    u.uShow.value = Math.max(0, Math.min(1, u.uShow.value + (on ? step : -step)))
    this.mesh.visible = u.uShow.value > 0 && !!quay
    if (!this.mesh.visible) return
    this.mesh.position.copy(view.position)
    u.uFace.value.set(Math.cos(quay.face), Math.sin(quay.face))
    u.uEye.value.fromArray(eye)
    u.uShip.value.set(quay.length, quay.beam / 2, tall, edge)
    u.uTime.value = this.still ? 0 : (now / 1000) % 3600
    u.uPixel.value = pixel
    // Walking off the spot lets the real room show through, so nobody walks into a wall.
    u.uShow.value = Math.min(u.uShow.value, harbourStrength(eye, quay))
    u.uDim.value = dim
  }

  off() { this.uniforms.uShow.value = 0; this.mesh.visible = false }

  dispose() {
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.parent.remove(this.mesh)
  }
}
