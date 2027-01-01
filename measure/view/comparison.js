// Draws one comparison object, at true size, behind the newest measurement.
import { BufferGeometry, CanvasTexture, Float32BufferAttribute, Mesh, MeshBasicMaterial, SRGBColorSpace, Vector3 } from 'three'
import { formatBig, placeBehind } from '../core/compare.js'
import { Pill, PILL_HEIGHT } from './pill.js'

const MAX_DRAW_DISTANCE = 40 // the 3D view stops at 100 m

export class ComparisonView {
  constructor(parent, imageUrl) {
    this.parent = parent
    this.imageUrl = imageUrl
    this.images = new Map() // item id -> { texture, aspect }
    // Unit picture: centred on x, standing on y = 0.
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3))
    geometry.setAttribute('uv', new Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2))
    geometry.setIndex([0, 1, 2, 0, 2, 3])
    // See-through, because the phone cannot tell which real things stand in front of it.
    this.mesh = new Mesh(geometry, new MeshBasicMaterial({
      transparent: true, opacity: 0, depthTest: false, depthWrite: false, toneMapped: false,
    }))
    this.mesh.renderOrder = 1
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    this.label = new Pill()
    this.label.sprite.renderOrder = 2
    this.label.sprite.visible = false
    parent.add(this.mesh, this.label.sprite)
    this.key = ''
  }

  load(item) {
    if (this.images.has(item.id)) return this.images.get(item.id)
    const entry = { texture: null, aspect: 1 }
    this.images.set(item.id, entry)
    const image = new Image()
    image.onload = () => {
      if (this.disposed) return
      entry.aspect = image.naturalWidth / image.naturalHeight
      const canvas = document.createElement('canvas'), k = 1400 / Math.max(image.naturalWidth, image.naturalHeight)
      canvas.width = Math.round(image.naturalWidth * k)
      canvas.height = Math.round(image.naturalHeight * k)
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
      entry.texture = new CanvasTexture(canvas)
      entry.texture.colorSpace = SRGBColorSpace
    }
    image.onerror = () => this.images.delete(item.id) // tried again on the next frame that needs it
    image.src = this.imageUrl + item.image
    return entry
  }

  update({ item, segment, store, view }) {
    const image = item && segment && this.load(item)
    if (!image?.texture) { this.hide(); return }
    const a = segment.a.position, b = segment.b.position
    const width = (item.along === 'width' ? item.value : item.value * image.aspect) / store.scale
    const height = width / image.aspect
    const key = [item.id, segment.id, store.scale].join()
    if (key !== this.key) {
      this.key = key
      this.mesh.material.map = image.texture
      this.mesh.material.opacity = 0
      this.mesh.material.needsUpdate = true
      const eye = view.position.toArray()
      const spot = placeBehind({ a, b, eye, size: [width, height], tan: view.tan, scale: store.scale })
      // Kept relative to the line, so it follows when AR tracking corrects the points.
      this.offset = spot.position.map((v, i) => v - a[i])
      this.turn = Math.atan2(-spot.back[0], -spot.back[2])
      this.distance = spot.distance * store.scale
    }
    // Far things are drawn nearer and smaller by the same factor, which looks identical.
    const place = new Vector3().fromArray(a).add(new Vector3().fromArray(this.offset))
    const range = place.distanceTo(view.position)
    // Taller things are looked up at, so the height is counted from eye level.
    const up = Math.max(place.y + height - view.position.y, view.position.y - place.y)
    this.tooBig = range < 15 / store.scale && (width > 2 * range * view.tan[0] || up > range * view.tan[1])
    const k = Math.min(1, MAX_DRAW_DISTANCE / store.scale / range)
    const shown = (p) => p.sub(view.position).multiplyScalar(k).add(view.position)
    const top = shown(place.clone().setY(place.y + height))
    this.mesh.position.copy(shown(place))
    this.mesh.scale.set(width * k, height * k, 1)
    this.mesh.rotation.y = this.turn
    this.mesh.visible = true
    this.mesh.material.opacity += (0.8 - this.mesh.material.opacity) * 0.12

    const far = this.distance > 15 ? `, ${formatBig(this.distance, store.units)} away` : ''
    this.label.setText(`${item.name}${far}`)
    const sprite = this.label.sprite, px = view.metersPerPixel(top)
    sprite.visible = !!view.project(top)
    sprite.position.copy(top)
    sprite.center.set(0.5, -0.25)
    sprite.scale.set(this.label.width * px, PILL_HEIGHT * px, 1)
  }

  hide() {
    this.mesh.visible = this.label.sprite.visible = false
    this.key = ''
    this.tooBig = false
  }

  dispose() {
    this.disposed = true
    for (const { texture } of this.images.values()) texture?.dispose()
    this.mesh.geometry.dispose()
    this.mesh.material.dispose()
    this.label.dispose()
    this.parent.remove(this.mesh, this.label.sprite)
  }
}
