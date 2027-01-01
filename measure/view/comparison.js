// Stands one 3D object, at true size, on the ground behind the newest measurement or at a chosen spot.
import { Box3, Group, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { distanceTo, formatBig, isBig, standBehind } from '../core/compare.js'
import { Pill, PILL_HEIGHT } from './pill.js'

const DRAW_RANGE = 45 // the 3D view stops at 100 m
const HINT_TIME = 7000

export class ComparisonView {
  constructor(parent, files) {
    this.parent = parent
    this.files = files
    this.loader = new GLTFLoader()
    this.models = new Map() // item id -> { object, size }
    this.holder = new Group()
    this.label = new Pill()
    this.label.sprite.renderOrder = 8
    parent.add(this.holder, this.label.sprite)
    this.hide()
  }

  load(item) {
    if (this.models.has(item.id)) return this.models.get(item.id)
    const entry = { object: null, size: null, failed: false }
    this.models.set(item.id, entry)
    this.loader.load(this.files + item.model, ({ scene }) => {
      const body = scene.getObjectByName('model')
      const size = new Box3().setFromObject(body).getSize(new Vector3())
      scene.scale.setScalar(item.value / (item.along === 'height' ? size.y : size.x))
      scene.traverse((m) => {
        if (!m.isMesh) return
        m.frustumCulled = false
        m.material.toneMapped = false
        m.renderOrder = m.name === 'shadow' ? 2 : 1
        m.material.depthWrite = m.name !== 'shadow'
      })
      // The phone cannot tell which real things stand in front, so nothing in the scene hides it.
      body.onBeforeRender = (renderer) => renderer.clearDepth()
      entry.size = size.multiplyScalar(scene.scale.x).toArray()
      entry.object = scene
      if (this.disposed) this.free(entry)
    }, undefined, (error) => {
      console.error('[measure]', error)
      entry.failed = true
      setTimeout(() => this.models.delete(item.id), 5000) // then try again
    })
    return entry
  }

  // segment: the measured line. placed: a spot chosen by the user, which wins over the line.
  // mode: 'here' = on this spot, 'fit' = far enough back to see it all, null = choose.
  update({ item, segment, placed, store, view, ground, mode }) {
    const home = placed || segment
    const model = item && home && this.load(item)
    this.loading = !!model && !model.object
    this.failed = !!model?.failed
    if (!model?.object) { this.hide(); return }
    const start = placed ? placed.position : segment.a.position
    const size = model.size.map((v) => v / store.scale)
    const eye = view.position.toArray()
    const key = [item.id, home.id, store.scale, mode].join()
    if (key !== this.key) {
      this.key = key
      this.since = performance.now()
      this.fit = mode ? mode === 'fit' : isBig(size, store.scale) && ground.indoors
      const spot = standBehind({
        a: start, b: placed ? null : segment.b.position, eye, size, tan: view.tan, scale: store.scale, fit: this.fit,
      })
      // Kept relative to the anchored point, so it follows when AR tracking corrects the point.
      this.offset = spot.position.map((v, i) => v - start[i])
      this.back = spot.back
      this.y = null
      this.holder.clear()
      this.holder.add(model.object)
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
    this.updateLabel(item, range * store.scale, place.setY(this.y + size[1]), store, view)
    const up = Math.max(this.y + size[1] - eye[1], eye[1] - this.y)
    const cropped = size[0] > 2 * range * view.tan[0] || up > range * view.tan[1]
    const name = item.name.replace(/^(Cheetah|Stone|Giraffe|Blue)/, (w) => w.toLowerCase())
    this.hint = !cropped || performance.now() - this.since > HINT_TIME ? ''
      : isBig(size.map((v) => v / 2.5), store.scale) ? `Swing your phone to see the whole ${name}`
        : `Step back to see the whole ${name}`
    this.canFit = Math.max(size[0], size[1]) * store.scale > 2.5
  }

  // Floats above the object, or at the edge of the screen when its top is out of view.
  updateLabel(item, meters, top, store, view) {
    const sprite = this.label.sprite, at = view.project(top)
    sprite.visible = !!at && at.x > -0.3 * view.width && at.x < 1.3 * view.width
    if (!sprite.visible) return
    this.label.setText(meters > 10 ? `${item.name}, ${formatBig(meters, store.units)} away` : item.name)
    const half = this.label.width / 2 + 8
    const x = Math.max(half, Math.min(view.width - half, at.x))
    const y = Math.max(168, Math.min(view.height - 330, at.y - 22))
    sprite.position.copy(view.at(x, y))
    const px = view.metersPerPixel(sprite.position)
    sprite.scale.set(this.label.width * px, PILL_HEIGHT * px, 1)
  }

  hide() {
    this.holder.visible = this.label.sprite.visible = this.canFit = this.fit = false
    this.key = this.hint = ''
  }

  free({ object }) {
    object?.traverse((m) => { m.geometry?.dispose(); m.material?.map?.dispose(); m.material?.dispose() })
  }

  dispose() {
    this.disposed = true
    for (const entry of this.models.values()) this.free(entry)
    this.label.dispose()
    this.parent.remove(this.holder, this.label.sprite)
  }
}
