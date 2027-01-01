// Measurement state. No DOM, no three.js, no AR.
//   point:   { position: [x,y,z], normal: [x,y,z], anchor?: any }
//   segment: { id, a: point, b: point }
// World positions stay raw; `scale` (set by calibration) is applied only when reading a length.
const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

export class MeasureStore {
  constructor({ storage = null, key = 'web-measure', units = 'imperial', onChange = () => {} } = {}) {
    this.storage = storage
    this.key = key
    this.onChange = onChange
    this.segments = []
    this.pending = null
    this.scale = 1
    this.calibrated = false
    this.units = units
    this.history = []
    try {
      const saved = JSON.parse(storage?.getItem(key) || '{}')
      if (Array.isArray(saved.history)) this.history = saved.history.filter((h) => h.meters > 0)
      if (saved.units === 'imperial' || saved.units === 'metric') this.units = saved.units
    } catch { /* corrupt or blocked storage: start empty */ }
  }

  get isEmpty() { return !this.pending && !this.segments.length }

  length(a, b) { return distance(a.position, b.position) * this.scale }

  place(point) {
    if (!this.pending) {
      this.pending = point
      this.#changed()
      return { type: 'start' }
    }
    if (distance(this.pending.position, point.position) < 0.0005) return { type: 'ignored' }
    const segment = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, a: this.pending, b: point }
    this.segments.push(segment)
    this.pending = null
    this.history.unshift({ id: segment.id, meters: this.length(segment.a, segment.b), calibrated: this.calibrated, at: Date.now() })
    this.history.length = Math.min(this.history.length, 200)
    this.#changed()
    return { type: 'end', segment }
  }

  // Removes the last point: an end point goes back to live measuring from its start.
  undo() {
    if (this.pending) {
      this.pending = null
    } else {
      const last = this.segments.pop()
      if (!last) return
      this.pending = last.a
      this.history = this.history.filter((h) => h.id !== last.id)
    }
    this.#changed()
  }

  clear() {
    this.segments = []
    this.pending = null
    this.#changed()
  }

  // Tracking restarted: old coordinates and the old scale mean nothing in the new world.
  // calibrated: true when the AR technology's own metres can be trusted.
  resetWorld(calibrated = false) {
    this.scale = 1
    this.calibrated = calibrated
    this.clear()
  }

  // Corrects every length in this session from one whose true length is known.
  calibrate(segment, trueMeters) {
    const next = trueMeters / distance(segment.a.position, segment.b.position)
    // Wide on purpose: the engine's own scale can be wrong by more than 10 times.
    if (!Number.isFinite(next) || next < 0.02 || next > 50) return false
    this.scale = next
    this.calibrated = true
    for (const s of this.segments) {
      const entry = this.history.find((h) => h.id === s.id)
      if (entry) Object.assign(entry, { meters: this.length(s.a, s.b), calibrated: true })
    }
    this.#changed()
    return true
  }

  setUnits(units) { this.units = units; this.#changed() }
  clearHistory() { this.history = []; this.#changed() }

  #changed() {
    try {
      this.storage?.setItem(this.key, JSON.stringify({ history: this.history, units: this.units }))
    } catch { /* storage full or blocked */ }
    this.onChange(this)
  }
}
