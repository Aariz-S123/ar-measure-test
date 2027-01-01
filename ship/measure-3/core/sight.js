// Finds a point from two looks at it, for surfaces the AR technology cannot see (screens, glass).
// A look is { origin, direction (unit) }. Pure math, same units as the camera position.
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]

// Below this the crossing point is too uncertain; above it the phone has moved enough.
export const MIN_ANGLE = 12

export const angleBetween = (a, b) =>
  (Math.acos(Math.max(-1, Math.min(1, dot(a.direction, b.direction)))) * 180) / Math.PI

// Returns { position, normal, distance } or null when the looks do not meet at one spot.
export function crossSights(a, b) {
  if (angleBetween(a, b) < MIN_ANGLE) return null
  const w = a.origin.map((v, i) => v - b.origin[i])
  const k = dot(a.direction, b.direction), d = dot(a.direction, w), e = dot(b.direction, w)
  const s = (k * e - d) / (1 - k * k), t = (e - k * d) / (1 - k * k)
  if (s <= 0 || t <= 0) return null
  const p = a.origin.map((v, i) => v + a.direction[i] * s), q = b.origin.map((v, i) => v + b.direction[i] * t)
  const gap = Math.hypot(...p.map((v, i) => v - q[i]))
  if (gap > 0.04 * Math.min(s, t)) return null
  return { position: p.map((v, i) => (v + q[i]) / 2), normal: b.direction.map((v) => -v), distance: t }
}
