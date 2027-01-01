// Comparison maths. No DOM, no three.js. All lengths are metres.
//   item: see resolveAsset in catalogue.js
import { formatLength } from './units.js'

// The item whose size is closest to the measured length, as a ratio.
export const closestItem = (items, meters) =>
  items.reduce((best, i) => (Math.abs(Math.log(i.value / meters)) < Math.abs(Math.log(best.value / meters)) ? i : best))

export function formatBig(meters, units) {
  if (meters < 10) return formatLength(meters, units)
  const n = Math.round(units === 'metric' ? meters : meters / 0.3048)
  return `${n.toLocaleString('en')} ${units === 'metric' ? 'm' : 'ft'}`
}

// At most two useful digits: a phone measurement does not support more.
const round = (n) => (n < 10 ? n.toFixed(1).replace(/\.0$/, '') : Number(n.toPrecision(2)).toLocaleString('en'))

export function compareText(item, meters) {
  const ratio = item.value / meters
  if (ratio > 0.95 && ratio < 1.05) return 'About the same size'
  if (ratio > 1) return `About ${round(ratio)} of yours ${{ height: 'stacked up', width: 'side by side' }[item.measure] || 'end to end'}`
  return `Yours is about ${round(1 / ratio)} times as long`
}

// Where an object stands, in world units: behind the measured line, or at a chosen spot when
// there is no b. Small things are parallel to the line; big ones keep their side to the viewer.
//   eye: camera position, size: [width, height, depth]
export const isBig = (size, scale = 1) => Math.max(...size) * scale > 6

export function standBehind({ a, b = null, eye, size, scale = 1, gap = 0.15 }) {
  const end = b || a
  const middle = a.map((v, i) => (v + end[i]) / 2)
  const flat = (x, z) => { const l = Math.hypot(x, z); return l > 1e-6 ? [x / l, 0, z / l] : null }
  const away = flat(middle[0] - eye[0], middle[2] - eye[2]) || [0, 0, -1]
  const distance = Math.hypot(middle[0] - eye[0], middle[2] - eye[2])
  const big = isBig(size, scale)
  let back = away
  const along = flat(end[0] - a[0], end[2] - a[2])
  const level = Math.hypot(end[0] - a[0], end[2] - a[2]) > 0.5 * Math.hypot(...a.map((v, i) => v - end[i]))
  if (along && level && !big) {
    // Parallel to the line, unless the line points away from the viewer.
    const side = [-along[2], 0, along[0]]
    const facing = side[0] * away[0] + side[2] * away[2]
    if (Math.abs(facing) > 0.5) back = side.map((v) => v * Math.sign(facing))
  }
  // How far its near side is from the viewer.
  let near = distance + gap / scale
  if (big) near = Math.max(near, size[1] * 0.35, Math.min(size[0] * 0.35, 8 / scale)) // close enough to tower over you, far enough to take in
  const push = b || big ? near - distance + size[2] / 2 : 0
  return { position: middle.map((v, i) => v + back[i] * push), back }
}

// Ask before showing these: they fill the view and pass through walls or the ceiling.
export const needsWarning = (item, indoors) =>
  item.value > 6 || (indoors && item.measure === 'height' && item.value > 2.5)

// Shortest level distance from the viewer to an object standing at position.
export function distanceTo({ position, back, size, eye }) {
  const x = position[0] - eye[0], z = position[2] - eye[2]
  const side = Math.abs(-back[2] * x + back[0] * z), depth = Math.abs(back[0] * x + back[2] * z)
  return Math.hypot(Math.max(0, side - size[0] / 2), Math.max(0, depth - size[2] / 2))
}

// Learns the floor or grass height, and whether there are walls, from the surfaces seen so far.
export class Ground {
  constructor() { this.heights = new Map(); this.walls = 0 }

  add({ position, normal }) {
    if (Math.abs(normal[1]) < 0.3) this.walls++
    if (normal[1] < 0.9) return
    const key = Math.round(position[1] / 0.05)
    const at = this.heights.get(key) || { count: 0, sum: 0 }
    at.count++
    at.sum += position[1]
    this.heights.set(key, at)
  }

  // The lowest level surface seen for a few frames, or null.
  get level() {
    const keys = [...this.heights].filter(([, h]) => h.count >= 8).map(([k]) => k)
    if (!keys.length) return null
    const { count, sum } = this.heights.get(Math.min(...keys))
    return sum / count
  }

  get indoors() { return this.walls >= 8 }
}

const EYE_HEIGHT = 1.4 // of a held phone, used only until a real surface is found

// Where a tap lands. Always gives a spot, so placing never has to wait for a surface.
//   origin, direction: the tapped ray. current: the surface under the reticle, if any.
//   floor: the known ground height, or null. far: the most metres away it may land.
// Returns { position, normal, level, exact } where level is the height used, or null for a raised surface.
export function tapSpot({ origin, direction, current = null, floor = null, scale = 1, far = 15 }) {
  const sideways = Math.hypot(direction[0], direction[2])
  const at = (level) => {
    const t = (level - origin[1]) / direction[1]
    return direction[1] < -0.02 && t > 0 ? t * sideways : Infinity
  }
  const spot = (d, level) => {
    const k = sideways > 1e-6 ? d / sideways : 0
    return [origin[0] + direction[0] * k, level, origin[2] + direction[2] * k]
  }
  const normal = [0, 1, 0]
  if (current?.normal[1] > 0.9) {
    // A table, step or floor: trust it close to where it was seen.
    const level = current.position[1], d = at(level)
    if (d < Infinity) {
      const position = spot(d, level)
      if (Math.hypot(position[0] - current.position[0], position[2] - current.position[2]) * scale < 1) return { position, normal, level: null, exact: true }
    }
  }
  const level = floor ?? origin[1] - EYE_HEIGHT / scale
  let most = far / scale
  // Do not land behind a wall.
  if (current && Math.abs(current.normal[1]) < 0.3) most = Math.min(most, Math.hypot(current.position[0] - origin[0], current.position[2] - origin[2]))
  return { position: spot(Math.min(at(level), most), level), normal, level, exact: floor !== null }
}
