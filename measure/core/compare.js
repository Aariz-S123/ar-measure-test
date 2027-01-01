// Comparison maths. No DOM, no three.js. All lengths are metres.
//   item: { id, name, along: 'width' | 'height', value, image, note, sourceUrl, estimated }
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
  if (ratio > 1) return `About ${round(ratio)} of yours ${item.along === 'height' ? 'stacked up' : 'end to end'}`
  return `Yours is about ${round(1 / ratio)} times as long`
}

// Where the picture goes, in world units: standing at the line's lowest point, just behind it,
// with its right side along the line. Objects too big to see from here move straight back until
// they fit, still at true size.
//   eye: camera position, tan: [half width, half height] of the view as tangents
export function placeBehind({ a, b, eye, size, tan, scale = 1, gap = 0.15, near = 6 }) {
  const middle = a.map((v, i) => (v + b[i]) / 2)
  const flat = (x, z) => { const l = Math.hypot(x, z); return l > 1e-6 ? [x / l, 0, z / l] : null }
  const away = flat(middle[0] - eye[0], middle[2] - eye[2]) || [0, 0, -1]
  let back = away
  const along = flat(b[0] - a[0], b[2] - a[2])
  const level = Math.hypot(b[0] - a[0], b[2] - a[2]) > 0.5 * Math.hypot(...a.map((v, i) => v - b[i]))
  if (along && level) {
    // Level with the line, unless the line points away from the viewer.
    const side = [-along[2], 0, along[0]]
    const facing = side[0] * away[0] + side[2] * away[2]
    if (Math.abs(facing) > 0.5) back = side.map((v) => v * Math.sign(facing))
  }
  const distance = Math.hypot(middle[0] - eye[0], middle[2] - eye[2])
  let push = gap / scale
  if (Math.max(...size) * scale > near) {
    push = Math.max(push, size[0] / (2 * 0.85 * tan[0]) - distance, size[1] / (0.75 * tan[1]) - distance)
    back = away
  }
  const position = middle.map((v, i) => v + back[i] * push)
  position[1] = Math.min(a[1], b[1])
  return { position, back, right: [-back[2], 0, back[0]], distance: distance + push }
}
