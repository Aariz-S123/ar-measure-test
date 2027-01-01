// Stands one 3D object, at true size, on the ground behind the newest measurement or at a chosen spot.
import { Box3, BoxGeometry, EdgesGeometry, Group, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { boxSize, scaleFor } from '../core/catalogue.js'
import { distanceTo, isBig, standBehind } from '../core/compare.js'
import { Pill, PILL_HEIGHT } from './pill.js'

const DRAW_RANGE = 45 // the 3D view stops at 100 m
const HINT_TIME = 7000
const KEEP = 3 // models held in memory

export class ComparisonView {
  constructor(parent, files) {
    this.parent = parent
    this.files = files
    this.loader = new GLTFLoader()
    this.models = new Map() // file -> { object, size }, oldest use first
    this.box = makeBox()
    this.holder = new Group()
    this.label = new Pill()
    this.label.sprite.renderOrder = 8
    parent.add(this.holder, this.label.sprite)
    this.hide()
  }

  load(item) {
    if (!item.model) return { object: null }
    const file = item.model.file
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
      scene.traverse((m) => {
        if (!m.isMesh) return
        m.frustumCulled = false
        m.material.toneMapped = false
        m.renderOrder = m.name === 'shadow' ? 2 : 1
        m.material.depthWrite = m.name !== 'shadow'
      })
      // The phone cannot tell which real things stand in front, so nothing in the scene hides it.
      body.onBeforeRender = (renderer) => renderer.clearDepth()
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
  update({ item, segment, placed, store, view, ground }) {
    const home = placed || segment
    if (!item || !home) { this.loading = this.failed = false; this.hide(); return }
    const model = this.load(item), ready = !!model.object
    this.loading = !!item.model && !ready
    this.failed = !!model.failed
    // A box of the real size stands in until the model is here.
    const stretch = ready ? scaleFor(item, model.size) : boxSize(item)
    const real = ready ? model.size.map((v, i) => v * stretch[i]) : stretch
    const start = placed ? placed.position : segment.a.position
    const size = real.map((v) => v / store.scale)
    const eye = view.position.toArray()
    const key = [item.id, home.id, store.scale, ready].join()
    if (key !== this.key) {
      this.key = key
      if (this.shown !== item.id + home.id) this.since = performance.now()
      this.shown = item.id + home.id
      const spot = standBehind({
        a: start, b: placed ? null : segment.b.position, eye, size, scale: store.scale,
      })
      // Kept relative to the anchored point, so it follows when AR tracking corrects the point.
      this.offset = spot.position.map((v, i) => v - start[i])
      this.back = spot.back
      this.y = null
      this.holder.clear()
      const object = ready ? model.object : this.box
      object.scale.fromArray(stretch)
      this.holder.add(object)
    }
    // Stand on the chosen surface, or else on the lowest ground found so far.
    const lowest = placed ? start[1] : Math.min(start[1], segment.b.position[1])
    const floor = placed?.normal[1] > 0.9 ? start[1] : Math.min(lowest, ground.level ?? lowest)
    this.y = this.y === null ? floor : this.y + (floor - this.y) * 0.15
    const position = [start[0] + this.offset[0], this.y, start[2] + this.offset[2]]

    // Far things are drawn nearer and smaller by the same factor, which looks identical.
    const place = new Vector3().fromArray(position)
    const reach = place.distanceTo(view.position) + Math.hypot(...size)
    const k = Math.min(1, DRAW_RANGE / reach)
    this.holder.position.copy(place).sub(view.position).multiplyScalar(k).add(view.position)
    this.holder.scale.setScalar(k / store.scale)
    this.holder.rotation.y = Math.atan2(-this.back[0], -this.back[2])
    this.holder.visible = true

    const range = distanceTo({ position, back: this.back, size, eye })
    this.updateLabel(item, place.setY(this.y + size[1]), view)
    const up = Math.max(this.y + size[1] - eye[1], eye[1] - this.y)
    const cropped = size[0] > 2 * range * view.tan[0] || up > range * view.tan[1]
    const name = item.generic ? item.name.toLowerCase() : item.name
    this.hint = !cropped || performance.now() - this.since > HINT_TIME ? ''
      : isBig(size.map((v) => v / 2.5), store.scale) ? `Swing your phone to see the whole ${name}`
        : `Step back to see the whole ${name}`
  }

  // Floats above the object, or at the edge of the screen when its top is out of view.
  updateLabel(item, top, view) {
    const sprite = this.label.sprite, at = view.project(top)
    sprite.visible = !!at && at.x > -0.3 * view.width && at.x < 1.3 * view.width
    if (!sprite.visible) return
    this.label.setText(item.name)
    const half = this.label.width / 2 + 8
    const x = Math.max(half, Math.min(view.width - half, at.x))
    const y = Math.max(168, Math.min(view.height - 330, at.y - 22))
    sprite.position.copy(view.at(x, y))
    const px = view.metersPerPixel(sprite.position)
    sprite.scale.set(this.label.width * px, PILL_HEIGHT * px, 1)
  }

  hide() {
    this.holder.visible = this.label.sprite.visible = false
    this.key = this.shown = this.hint = ''
  }

  free({ object }) {
    object?.traverse((m) => { m.geometry?.dispose(); m.material?.map?.dispose(); m.material?.dispose() })
  }

  dispose() {
    this.disposed = true
    for (const entry of this.models.values()) this.free(entry)
    this.free({ object: this.box })
    this.label.dispose()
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
