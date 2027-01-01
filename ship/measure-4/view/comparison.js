// Stands one 3D object behind the newest measurement or at a chosen spot: at true size, or as an exact scale
// model when it is too big to see whole.
import { Box3, BoxGeometry, EdgesGeometry, Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { boxSize, scaleFor } from '../core/catalogue.js'
import { distanceTo, ease, fitRatio, fitWhole, isBig, needsWarning, standBehind, Steady } from '../core/compare.js'
import { fromShip, quayEdge } from '../core/quay.js'
import { Harbour } from './harbour.js'
import { Pill, PILL_HEIGHT } from './pill.js'
import { isShip, ShipParts } from './ship.js'

const DRAW_RANGE = 45 // the 3D view stops at 100 m
const HINT_TIME = 7000
const MOVE_TIME = 300 // ms to glide to a new spot
const KEEP = 3 // models held in memory
const TURN = 0.5 // how far long 'soft' models are turned from side-on, about 29 degrees

export class ComparisonView {
  constructor(parent, files, previews = {}) {
    this.parent = parent
    this.previews = previews
    this.files = files
    this.loader = new GLTFLoader()
    this.models = new Map() // file -> { object, size }, oldest use first
    this.box = makeBox()
    this.holder = new Group()
    this.label = new Pill({ fill: 'rgba(38,38,40,.72)', ink: '#fff' })
    this.label.sprite.renderOrder = 8
    this.steady = new Steady()
    this.slip = { x: 0, y: 0 } // how far the label is pushed to stay on screen
    parent.add(this.holder, this.label.sprite)
    this.harbour = new Harbour(parent)
    this.hide()
  }

  load(item) {
    if (!item.model) return { object: null }
    const file = this.previews[item.model.file] || item.model.file
    const entry = this.models.get(file) || this.fetch(file)
    this.models.delete(file)
    this.models.set(file, entry)
    for (const [old, e] of this.models) {
      if (this.models.size <= KEEP) break
      this.models.delete(old)
      e.dropped = true
      this.free(e)
    }
    return entry
  }

  fetch(file) {
    const entry = { object: null, size: null, failed: false }
    this.loader.load(this.files + file, ({ scene }) => {
      const body = scene.getObjectByName('model')
      entry.size = new Box3().setFromObject(body).getSize(new Vector3()).toArray()
      entry.size[2] = body.userData.width ?? entry.size[2] // without mirrors
      entry.look = body.userData.look
      scene.traverse((m) => {
        if (!m.isMesh) return
        m.frustumCulled = false
        const shadow = m.name === 'shadow'
        const clear = m.material.transparent && !shadow // balcony glass
        m.renderOrder = clear ? 3 : shadow ? 2 : 1
        m.material.toneMapped = !shadow
        m.material.depthWrite = !shadow && !clear
        if (shadow) entry.shadow = m
        if (!shadow) for (const map of [m.material.map, m.material.normalMap, m.material.roughnessMap]) if (map) map.anisotropy = 4
      })
      if (isShip(body)) entry.ship = new ShipParts(scene, body, this.loader, this.files)
      entry.object = scene
      if (this.disposed || entry.dropped) this.free(entry)
    }, undefined, (error) => {
      console.error('[measure]', error)
      entry.failed = true
      setTimeout(() => { if (this.models.get(file) === entry) this.models.delete(file) }, 5000) // then try again
    })
    return entry
  }

  // segment: the measured line. placed: a spot chosen by the user, which wins over the line.
  // real: show a big object at real size instead of as a scale model.
  // aside: what to show beside a ship at real size, gain: room brightness, dim: below 1 while tracking is weak
  // placing: a new floor spot is being chosen, so the real floor must be in full view
  update({ item, real, segment, placed, store, view, ground, aside = {}, gain = 1, dim = 1, placing = false }) {
    const home = placed || segment
    if (!item || !home) { this.loading = this.failed = false; this.hide(); return }
    const model = this.load(item), ready = !!model.object
    this.loading = !!item.model && !ready
    this.failed = !!model.failed
    // A box of the real size stands in until the model is here.
    const soft = ready && model.look === 'soft'
    this.look = model.look
    this.ship = model.ship || null
    // A long ship is only ever at real size at the spot and heading that were locked for it.
    const quay = (real && ready && model.ship && placed?.quay) || null
    if (model.ship) real = !!quay
    this.quay = quay
    // 'soft' models are never stretched: only one scale for all three sides.
    const stretch = ready ? scaleFor(item, model.size, soft ? 1 : undefined) : boxSize(item)
    const full = ready ? model.size.map((v, i) => v * stretch[i]) : stretch // metres
    const now = performance.now(), scale = store.scale, eye = view.position.toArray()
    const start = placed ? placed.position : segment.a.position
    const key = [item.id, home.id, scale, ready, real, quay?.id].join()
    if (key !== this.key) {
      const before = this.shown?.startsWith(`${item.id} `) && this.pose
      const shown = `${item.id} ${home.id} ${real}`
      if (this.shown !== shown) this.since = now
      const height = (eye[1] - start[1]) * scale, away = Math.hypot(...start.map((v, i) => v - eye[i])) * scale
      const raised = !!placed && height < 0.9 // a table, not the floor
      const shrink = !real && (needsWarning(item, ground.indoors) || (raised && Math.max(...full) > 1))
      if (!shrink) this.ratio = 1
      else if (!before || !(this.ratio < 1) || !this.wasReady) this.ratio = soft ? fitWhole(full, away, view.tan, TURN) : fitRatio(full, away, view.tan)
      this.size = full.map((v) => (v * this.ratio) / scale)
      const end = placed ? start : segment.b.position, long = soft && this.size[0] > 4 * this.size[2]
      const spot = quay ? { position: quay.origin, back: quay.heading }
        : standBehind({ a: start, b: placed ? null : end, eye, size: this.size, scale })
      // Turned behind a line, its near end must not reach over the line.
      if (long && !quay && !placed) spot.position = spot.position.map((v, i) => v + spot.back[i] * this.size[0] / 2 * Math.sin(TURN))
      if (model.shadow && soft) model.shadow.visible = !quay // at real size it floats instead
      // Kept relative to the anchored point, so it follows when AR tracking corrects the point.
      this.offset = spot.position.map((v, i) => v - (quay ? quay.from : start)[i])
      this.back = spot.back
      if (placed?.auto && !shrink && !raised && !isBig(this.size, scale)) {
        // First look: far enough back along the floor to see all of it.
        const level = Math.hypot(start[0] - eye[0], start[2] - eye[2])
        const need = Math.min(4 / scale, Math.max(this.size[0] / (1.7 * view.tan[0]), this.size[1] / (1.1 * view.tan[1])))
        this.offset = this.back.map((v) => v * Math.max(0, need - level))
      }
      // A scale model is turned a little, to show its front as well as its side. A ship's bow is at its other end.
      this.face = Math.atan2(-this.back[0], -this.back[2])
      const yaw = quay ? quay.yaw : this.face + (this.ratio === 1 ? 0 : long ? TURN : placed ? -0.45 : 0)
      this.key = key
      this.shown = shown
      this.wasReady = ready
      this.target = { yaw, unit: this.ratio / scale }
      // Glide from the old spot. A new object grows into place instead.
      // At real size a ship is simply there: it never flies through the viewer or grows.
      this.from = before && !quay && !this.wasQuay ? { ...this.pose, position: this.pose.position.clone() } : null
      this.moved = quay || this.wasQuay ? -Infinity : now
      this.wasQuay = !!quay
      this.steady.held = null
      this.holder.clear()
      const object = ready ? model.object : this.box
      object.scale.fromArray(stretch)
      this.holder.add(object)
    }
    const size = this.size, seen = view.project(new Vector3().fromArray(start)), gap = Math.hypot(...start.map((v, i) => v - eye[i])) * scale
    this.homeInView = !!seen && seen.x > 0 && seen.x < view.width && seen.y > 0 && seen.y < view.height && gap > 0.4 && gap < 4
    // Stand on the chosen surface. Behind a line, a scale model shares the line's surface and a
    // full-size object uses the lowest ground found so far.
    const lowest = placed ? start[1] : Math.min(start[1], segment.b.position[1])
    const level = placed || (this.ratio < 1 && segment.a.normal[1] > 0.9) ? lowest : Math.min(lowest, ground.level ?? lowest)
    const position = this.steady.update([start[0] + this.offset[0], quay ? start[1] + this.offset[1] : level, start[2] + this.offset[2]], Math.min(0.1, (now - (this.last || now)) / 1000))
    this.last = now

    const t = ease((now - this.moved) / MOVE_TIME), place = new Vector3().fromArray(position)
    let { yaw, unit } = this.target
    if (this.from) {
      place.lerpVectors(this.from.position, place, t)
      const turn = Math.atan2(Math.sin(yaw - this.from.yaw), Math.cos(yaw - this.from.yaw))
      yaw = this.from.yaw + turn * t
      unit = this.from.unit * (unit / this.from.unit) ** t
    } else unit *= 0.75 + 0.25 * t
    this.pose = { position: place, yaw, unit }

    // Far things are drawn nearer and smaller by the same factor, which looks identical.
    const reach = place.distanceTo(view.position) + Math.hypot(...size)
    const k = Math.min(1, DRAW_RANGE / reach)
    this.holder.position.copy(place).sub(view.position).multiplyScalar(k).add(view.position)
    this.holder.scale.setScalar(k * unit)
    this.holder.rotation.y = yaw
    this.holder.visible = true

    const range = distanceTo({ position, back: this.back, size, eye })
    const big = needsWarning(item, ground.indoors)
    this.drawn = { k, place, yaw, unit }
    if (model.ship) {
      const [x, y, z] = fromShip(eye, { origin: position, face: yaw }).map((v) => v / unit)
      const around = !!quay && aside.around !== 'room' && !placing
      const world = quay && fromShip(eye, { origin: position, face: quay.face }, scale)
      this.harbour.update({ on: around, quay, eye: world, edge: quay && quayEdge(quay), tall: full[1] * 0.68, view, pixel: (2 * view.tan[1]) / view.pixels, dim })
      model.ship.update({ ...aside, harbour: around ? { edge: quayEdge(quay) } : null, real: !!quay, turned: !!quay?.turned, stretch: stretch[0], eye: [x, y, z], pixels: view.pixels, zoom: 1 / view.tan[1], metres: scale / k, air: gain, dim: quay ? dim : 1 })
    }
    else this.harbour.off()
    const text = this.ratio < 1 ? `${item.name} · 1:${+(1 / this.ratio).toPrecision(3)}` : big ? `${item.name} · real size` : item.name
    if (quay) this.label.sprite.visible = false // a fixed line of text says it instead
    else this.updateLabel(text, new Vector3(place.x, place.y + (full[1] * unit), place.z), view)
    const up = Math.max(position[1] + size[1] - eye[1], eye[1] - position[1])
    const cropped = this.ratio === 1 && (size[0] > 2 * range * view.tan[0] || up > range * view.tan[1])
    const name = item.generic ? item.name.toLowerCase() : item.name
    this.hint = !cropped || now - this.since > HINT_TIME ? ''
      : quay ? 'Turn slowly to look along the ship'
      : isBig(size.map((v) => v / 2.5), scale) ? `Swing your phone to see the whole ${name}`
        : `Step back to see the whole ${name}`
  }

  // Fixed just above the object. When that is off screen it slides to the nearest edge and back.
  updateLabel(text, top, view) {
    const sprite = this.label.sprite, at = view.project(top)
    const near = !!at && at.x > -0.3 * view.width && at.x < 1.3 * view.width
    const material = sprite.material, fresh = !sprite.visible
    material.opacity = fresh ? 0 : material.opacity + ((near ? 1 : 0) - material.opacity) * 0.2
    sprite.visible = near || material.opacity > 0.02
    if (!at) return
    this.label.setText(text)
    const half = this.label.width / 2 + 8
    const x = Math.max(half, Math.min(view.width - half, at.x)) - at.x
    const y = Math.max(168, Math.min(view.height - 330, at.y - 24)) - at.y
    const k = fresh ? 1 : 0.15
    this.slip.x += (x - this.slip.x) * k
    this.slip.y += (y - this.slip.y) * k
    sprite.position.copy(view.at(at.x + this.slip.x, at.y + this.slip.y))
    const px = view.metersPerPixel(sprite.position)
    sprite.scale.set(this.label.width * px, PILL_HEIGHT * px, 1)
  }

  hide() {
    this.holder.visible = this.label.sprite.visible = false
    this.harbour.off()
    this.key = this.shown = this.hint = ''
    this.ratio = 1
    this.pose = this.ship = this.quay = null
  }

  free({ object, ship }) {
    ship?.free()
    object?.traverse((m) => {
      m.geometry?.dispose()
      for (const map of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) m.material?.[map]?.dispose()
      m.material?.dispose()
    })
  }

  dispose() {
    this.disposed = true
    for (const entry of this.models.values()) this.free(entry)
    this.free({ object: this.box })
    this.label.dispose()
    this.harbour.dispose()
    this.parent.remove(this.holder, this.label.sprite)
  }
}

// One metre on each side, standing on the ground.
function makeBox() {
  const shape = new BoxGeometry().translate(0, 0.5, 0)
  const box = new Group()
  const fill = new Mesh(shape, new MeshBasicMaterial({ color: '#ffd60a', transparent: true, opacity: 0.16, depthWrite: false, depthTest: false, toneMapped: false }))
  const edges = new LineSegments(new EdgesGeometry(shape), new LineBasicMaterial({ color: '#ffd60a', depthTest: false, toneMapped: false }))
  for (const m of [fill, edges]) { m.frustumCulled = false; m.renderOrder = 1; box.add(m) }
  return box
}
