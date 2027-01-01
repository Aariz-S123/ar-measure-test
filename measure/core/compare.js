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

// Only level surfaces below the phone count. ARKit also reports ceilings as level.
export const canStand = ({ position, normal }, eye, scale = 1) => normal[1] > 0.9 && position[1] < eye[1] - 0.25 / scale

// Learns level surfaces, and whether there are walls, from what the phone has found so far.
export class Ground {
  constructor() { this.heights = new Map(); this.walls = 0 }

  add({ position, normal }, eye = [0, Infinity, 0], scale = 1) {
    if (Math.abs(normal[1]) < 0.3) this.walls++
    if (!canStand({ position, normal }, eye, scale)) return
    const key = Math.round(position[1] / 0.05)
    const at = this.heights.get(key) || { count: 0, sum: 0, spots: new Map() }
    at.count++
    at.sum += position[1]
    at.spots.set([Math.round(position[0] * 4), Math.round(position[2] * 4)].join(), position)
    this.heights.set(key, at)
  }

  get levels() { return [...this.heights.values()].filter((h) => h.count >= 8).map((h) => ({ y: h.sum / h.count, spots: h.spots })) }

  // The lowest level surface seen for a few frames, or null.
  get level() { return this.levels.reduce((low, h) => (low === null || h.y < low ? h.y : low), null) }

  // Where a ray meets a known surface, within reach metres of where that surface was seen. Otherwise null.
  under({ origin, direction }, scale = 1, reach = 1) {
    if (direction[1] > -0.02) return null
    for (const { y, spots } of this.levels.sort((a, b) => b.y - a.y)) {
      const t = (y - origin[1]) / direction[1]
      if (t <= 0) continue
      const position = [origin[0] + direction[0] * t, y, origin[2] + direction[2] * t]
      if ([...spots.values()].some((p) => Math.hypot(p[0] - position[0], p[2] - position[2]) * scale < reach)) return { position, normal: [0, 1, 0] }
    }
    return null
  }

  get indoors() { return this.walls >= 8 }
}

// A scale-model ratio (1:20, 1:400...) that shows the whole object comfortably from this distance.
//   size: [x, y, z], distance: both in metres. tan: half the view as [across, up] tangents.
export function fitRatio(size, distance, tan) {
  const d = Math.max(0.5, Math.min(2.5, distance))
  const across = Math.min(1.2, 2 * d * tan[0] * 0.82), up = Math.min(1.2, 2 * d * tan[1] * 0.42)
  const n = Math.max(1, (size[0] * 0.9 + size[2] * 0.44) / across, size[1] / up)
  const ten = 10 ** Math.floor(Math.log10(n))
  return 1 / ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((m) => m * ten >= n - 1e-9) * ten)
}

// The same for a long object turned to show one end, allowing for that end being nearer and so looking bigger.
//   turn: radians away from side-on. fill: the share of the screen's width it should take.
export function fitWhole(size, distance, tan, turn, fill = 0.82) {
  const d = Math.max(0.5, Math.min(2.5, distance)), edge = fill * tan[0]
  const half = (size[0] * Math.cos(turn) + size[2] * Math.sin(turn)) / 2, nearer = (size[0] * Math.sin(turn) + size[2] * Math.cos(turn)) / 2
  const across = (half + edge * nearer) / (edge * d), up = (size[1] + nearer) / (2 * d * tan[1] * 0.42)
  const n = Math.max(1, across, up), step = 10 ** (Math.floor(Math.log10(n)) - 1)
  return 1 / (Math.ceil(n / step - 1e-9) * step)
}

// Stands a very long object at real size so the part near its front is straight ahead and the rest runs away
// from the viewer, as it would beside a real one. The viewer always stays outside it.
//   at: the chosen spot, clear: metres kept between the viewer and its side, part: how far forward of its
//   middle the part ahead is, as a share of its length
export function standAlong({ at, eye, size, turn, scale = 1, clear = 24, part = 0.2 }) {
  const x = at[0] - eye[0], z = at[2] - eye[2], far = Math.hypot(x, z)
  const back = far > 1e-6 ? [x / far, 0, z / far] : [0, 0, -1], right = [-back[2], 0, back[0]]
  const ahead = Math.max(far, clear / scale / Math.cos(turn)), along = size[0] * part, half = size[2] / 2
  const across = along * Math.cos(turn) - half * Math.sin(turn), near = along * Math.sin(turn) + half * Math.cos(turn)
  const position = at.map((v, i) => (i === 1 ? v : eye[i] + back[i] * (ahead + near) - right[i] * across))
  return { position, back: back.map((v, i) => v * Math.cos(turn) + right[i] * Math.sin(turn)) }
}

// Ignores small tracking corrections and glides through larger ones, so a placed object never trembles.
export class Steady {
  constructor(still = 0.015) { this.still = still; this.held = null; this.moving = false }

  reset(to) { this.held = [...to]; this.moving = false }

  update(target, seconds = 1 / 60) {
    if (!this.held) this.reset(target)
    const gap = Math.hypot(...target.map((v, i) => v - this.held[i]))
    if (gap > this.still) this.moving = true
    if (gap < this.still * 0.1) this.moving = false
    const k = this.moving ? 1 - Math.exp(-4 * seconds) : 0
    this.held = this.held.map((v, i) => v + (target[i] - v) * k)
    return this.held
  }
}

export const ease = (t) => { const k = Math.max(0, Math.min(1, t)); return k * k * (3 - 2 * k) }
