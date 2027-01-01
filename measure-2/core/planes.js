// Finds the surface under the reticle from a sparse, noisy 3D point cloud.
// Pure math: vectors are [x,y,z], +Y is up (gravity aligned). Every tolerance is relative to
// distance, so the result is equally good when the engine's scale is wrong.
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const len = (a) => Math.hypot(a[0], a[1], a[2])
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
const UP = [0, 1, 0]

// Deterministic, so identical input always gives an identical surface.
function random(seed) {
  let s = seed >>> 0
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 }
}

function centroid(points) {
  let c = [0, 0, 0]
  for (const p of points) c = add(c, p)
  return c.map((v) => v / points.length)
}

// Least squares refinement that keeps horizontal planes level and vertical planes plumb.
function refit(kind, normal, points) {
  const c = centroid(points)
  if (kind === 'horizontal') return { kind, normal: UP, point: c }
  if (kind === 'vertical') {
    let xx = 0, zz = 0, xz = 0
    for (const p of points) {
      const x = p[0] - c[0], z = p[2] - c[2]
      xx += x * x; zz += z * z; xz += x * z
    }
    const along = 0.5 * Math.atan2(2 * xz, xx - zz)
    return { kind, normal: [-Math.sin(along), 0, Math.cos(along)], point: c }
  }
  // Free plane: regress height over the hypothesis plane.
  const [u, v] = basis(normal)
  let uu = 0, vv = 0, uv = 0, uh = 0, vh = 0
  for (const p of points) {
    const d = sub(p, c), a = dot(d, u), b = dot(d, v), h = dot(d, normal)
    uu += a * a; vv += b * b; uv += a * b; uh += a * h; vh += b * h
  }
  const det = uu * vv - uv * uv
  if (Math.abs(det) < 1e-14) return { kind, normal, point: c }
  const ga = (uh * vv - vh * uv) / det, gb = (vh * uu - uh * uv) / det
  return { kind, normal: unit(add(add(normal, u, -ga), v, -gb)), point: c }
}

function basis(n) {
  const u = unit(cross(Math.abs(n[1]) < 0.9 ? UP : [1, 0, 0], n))
  return [u, cross(n, u)]
}

// Points strung along a line fit infinitely many planes; require spread in both directions.
function minorSpread(normal, points) {
  const c = centroid(points), [u, v] = basis(normal)
  let uu = 0, vv = 0, uv = 0
  for (const p of points) {
    const d = sub(p, c), a = dot(d, u), b = dot(d, v)
    uu += a * a; vv += b * b; uv += a * b
  }
  const tr = uu + vv, det = uu * vv - uv * uv
  return Math.sqrt(Math.max(0, tr / 2 - Math.sqrt(Math.max(0, (tr * tr) / 4 - det))) / points.length)
}

export function intersect(ray, plane, { minRange = 0.1, maxRange = 8 } = {}) {
  const facing = dot(plane.normal, ray.direction)
  if (Math.abs(facing) < 0.1) return null // grazing: tiny noise becomes a huge error
  const t = dot(sub(plane.point, ray.origin), plane.normal) / facing
  if (t < minRange || t > maxRange) return null
  return {
    position: add(ray.origin, ray.direction, t),
    normal: facing > 0 ? plane.normal.map((v) => -v) : plane.normal,
    distance: t,
  }
}

// ray: { origin, direction (unit) }. prior: previously returned plane, favoured for stability.
// Returns { position, normal, distance, plane, inliers } or null.
export function estimateSurface(points, ray, options = {}) {
  const { minRange = 0.1, maxRange = 8, prior = null, minInliers = 6 } = options
  const seen = []
  for (const p of points) {
    const d = sub(p, ray.origin), t = dot(d, ray.direction)
    if (t < minRange || t > maxRange * 1.2) continue
    const slope = len(add(d, ray.direction, -t)) / t
    if (slope < 0.45) seen.push({ p, t, slope })
  }
  seen.sort((a, b) => a.slope - b.slope)
  // Prefer a tight cone around the reticle; open it only where the surface has little texture.
  let near = seen.filter((s) => s.slope < 0.22)
  if (near.length < 14) near = seen
  near = near.slice(0, 160)
  if (near.length < minInliers) return null

  const depth = near.map((s) => s.t).sort((a, b) => a - b)[near.length >> 1]
  const tolerance = 0.015 * depth
  const rand = random(near.length * 7919)
  const pick = () => near[Math.floor(rand() * near.length)].p

  const hypotheses = []
  if (prior) hypotheses.push({ ...prior, bonus: 1.1 })
  for (let i = 0; i < Math.min(40, near.length); i++) {
    hypotheses.push({ kind: 'horizontal', normal: UP, point: near[i].p, bonus: 1.15 })
  }
  for (let i = 0; i < 70; i++) {
    const a = pick(), b = pick(), d = [b[0] - a[0], 0, b[2] - a[2]]
    if (len(d) > 0.03 * depth) hypotheses.push({ kind: 'vertical', normal: unit(cross(d, UP)), point: a, bonus: 1.15 })
  }
  for (let i = 0; i < 90; i++) {
    const a = pick(), n = cross(sub(pick(), a), sub(pick(), a))
    if (len(n) > 1e-3 * depth * depth) hypotheses.push({ kind: 'free', normal: unit(n), point: a, bonus: 1 })
  }

  const scored = []
  for (const h of hypotheses) {
    let score = 0, count = 0
    for (const s of near) {
      const e = Math.abs(dot(sub(s.p, h.point), h.normal)) / tolerance
      if (e < 1) { score += (1 - e * e) / (1 + (s.slope / 0.12) ** 2); count++ }
    }
    if (count >= minInliers) scored.push({ h, score: score * h.bonus })
  }
  scored.sort((a, b) => b.score - a.score)

  for (const { h } of scored.slice(0, 12)) {
    const inliers = near.filter((s) => Math.abs(dot(sub(s.p, h.point), h.normal)) < tolerance).map((s) => s.p)
    if (minorSpread(h.normal, inliers) < 0.012 * depth) continue
    const plane = refit(h.kind, h.normal, inliers)
    const hit = intersect(ray, plane, { minRange, maxRange })
    if (!hit) continue
    // Never report a spot far from the evidence.
    const support = Math.min(...inliers.map((p) => len(sub(p, hit.position))))
    if (support > 0.25 * hit.distance) continue
    return { ...hit, plane, inliers: inliers.length }
  }
  return null
}

// Keeps recent feature points and the last surface, so the reticle stays steady between frames.
export class SurfaceTracker {
  constructor(options = {}) {
    this.options = options
    this.points = new Map()
    this.plane = null
  }

  add(id, position, now) { this.points.set(id, { position, now }) }

  reset() { this.points.clear(); this.plane = null }

  // extend: while a measurement is open, blank areas may continue the surface last seen.
  hit(ray, now, { extend = false } = {}) {
    for (const [id, p] of this.points) if (now - p.now > 4000) this.points.delete(id)
    const cloud = Array.from(this.points.values(), (p) => p.position)
    const found = estimateSurface(cloud, ray, { ...this.options, prior: this.plane })
    if (found) {
      this.plane = found.plane
      return found
    }
    if (extend && this.plane) {
      const hit = intersect(ray, this.plane, this.options)
      if (hit && len(sub(hit.position, this.plane.point)) < hit.distance) return { ...hit, plane: this.plane, inliers: 0 }
    }
    return null
  }
}

// Averages recent hits when the phone is held still; otherwise returns the newest one.
export function steadyPoint(samples, now, windowMs = 300) {
  const last = samples[samples.length - 1]
  if (!last) return null
  const recent = samples.filter((s) => now - s.time < windowMs)
  const limit = 0.014 * last.hit.distance
  if (recent.length < 3 || recent.some((s) => len(sub(s.hit.position, last.hit.position)) > limit)) return last.hit
  return { ...last.hit, position: centroid(recent.map((s) => s.hit.position)) }
}
