// Standing on a quay beside a very long ship at real size. No DOM, no three.js.
// Everything is fixed once, when a floor spot is chosen, and never follows the phone afterwards.
// Lengths are metres unless a comment says world units; scale is metres per world unit.
export const EYE_MIN = 0.9 // a surface nearer to the phone than this is a table, not a floor
export const RANGES = { close: 12, quay: 25, harbour: 65 } // metres from the viewer to the ship's side

const LEVEL = Math.cos((5 * Math.PI) / 180)
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a))

// The level direction the phone points in, or the last good one while it points nearly straight up or down.
export function headingFrom(forward, last = null) {
  const l = Math.hypot(forward[0], forward[2])
  return l < 0.2 ? last : [forward[0] / l, 0, forward[2] / l]
}

// Why a surface cannot carry the ship: '' when it can. hit: { position, normal }, eye: world units
export function floorProblem(hit, eye, scale = 1) {
  if (hit.normal[1] < LEVEL) return 'That surface is not level. Tap flat floor'
  return (eye[1] - hit.position[1]) * scale < EYE_MIN ? 'That looks like a table. Tap the floor for real size' : ''
}

// The height the ship's water goes at, so that real size never has to wait for a tap.
//   heights: world heights of level surfaces, best first. The first one low enough to be a floor wins.
//   With none, a phone is taken to be held PHONE_UP metres above the floor, and the answer says it is a guess.
export const PHONE_UP = 1.4
export function floorUnder(heights, eye, scale = 1) {
  const y = heights.find((h) => Number.isFinite(h) && (eye[1] - h) * scale >= EYE_MIN)
  return y === undefined ? { floor: eye[1] - PHONE_UP / scale, guessed: true } : { floor: y, guessed: false }
}

// Stands the middle of the ship straight ahead, side-on, with its water level at the floor.
// The floor's height is carried out level, so a slightly tilted floor reading cannot tip the ship.
//   eye: world units, floor: world y, heading: from headingFrom, range: metres to the side,
//   length and beam: metres, turned: swap the ends (by turning it round, never by mirroring)
// Returns world units and a yaw. The model's bow is at -x, its near side at +z.
export function placeAtQuay({ eye, floor, heading, range, length, beam, turned = false, scale = 1 }) {
  const away = (range + beam / 2) / scale, face = Math.atan2(-heading[0], -heading[2])
  return {
    origin: [eye[0] + heading[0] * away, floor, eye[2] + heading[2] * away],
    face, yaw: face + (turned ? Math.PI : 0), heading, range, length, beam, turned,
  }
}

// A world point seen from the ship: metres from its middle towards the stern, up from the water, and out to the viewer's side.
export function fromShip(at, { origin, face }, scale = 1) {
  const x = (at[0] - origin[0]) * scale, z = (at[2] - origin[2]) * scale, c = Math.cos(face), s = Math.sin(face)
  return [x * c - z * s, (at[1] - origin[1]) * scale, x * s + z * c]
}

const share = (x, { length, turned }) => 0.5 + (turned ? -x : x) / length

// Where the viewer stands along the ship: 0 at the bow, 1 at the stern.
export const stationOf = (eye, ship, scale) => Math.max(0, Math.min(1, share(fromShip(eye, ship, scale)[0], ship)))

// Where the phone points on the ship's near side, or null when it misses.
export function gazeStation(eye, forward, ship, scale = 1) {
  const a = fromShip(eye, ship, scale), c = Math.cos(ship.face), s = Math.sin(ship.face)
  const along = forward[0] * c - forward[2] * s, out = forward[0] * s + forward[2] * c
  if (Math.abs(out) < 0.05) return null
  const t = (ship.beam / 2 - a[2]) / out, at = share(a[0] + along * t, ship)
  return t > 0 && at >= 0 && at <= 1 ? at : null
}

// Where the drawn quay ends and the water begins, in metres out from the middle of the ship.
export const QUAY_AHEAD = 3
export const quayEdge = ({ range, beam }) => range + beam / 2 - QUAY_AHEAD

// How solid the drawn harbour is: whole at the chosen spot, faint once the viewer has walked 2 m from it.
export function harbourStrength(eye, { range, beam }) {
  const t = Math.max(0, Math.min(1, (Math.hypot(eye[0], eye[2] - range - beam / 2) - 1.2) / 0.8))
  return 1 - 0.75 * t * t * (3 - 2 * t)
}

// How far the head turns from one end of the ship to the other, in radians.
export function sweep(eye, ship, scale = 1) {
  const [x, , z] = fromShip(eye, ship, scale), half = ship.length / 2
  return Math.abs(wrap(Math.atan2(half - x, z) - Math.atan2(-half - x, z)))
}

// Air between the viewer and the ship takes a little contrast away. Starts at 30 m and stays faint.
export const haze = (metres) => Math.min(0.22, 1 - Math.exp(-0.0014 * Math.max(0, metres - 30)))

// Is a fine part, like a railing post, still wide enough on screen to draw? Holds its last answer near the limit.
//   pixels: screen height in pixels, zoom: the projection's up factor, depth: metres
export function showFine(size, depth, pixels, zoom, before) {
  const p = (size * pixels * Math.abs(zoom)) / (2 * Math.max(0.01, depth))
  return p > 1.25 * (before ? 0.85 : 1.15)
}

// The nearest and furthest distances the phone's own 3D view can draw, read from its projection.
export function depthRange(projection) {
  const a = projection[10], b = projection[14], far = b / (a + 1)
  return { near: Math.abs(b / (a - 1)), far: Number.isFinite(far) && far > 0 ? far : Infinity }
}
