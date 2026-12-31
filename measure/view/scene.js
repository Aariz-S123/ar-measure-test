// Everything drawn in 3D: reticle, endpoints, lines, distance pills, ruler ticks.
import {
  CanvasTexture, CircleGeometry, DoubleSide, Group, Matrix4, Mesh, MeshBasicMaterial, Quaternion,
  RingGeometry, SphereGeometry, Sprite, SpriteMaterial, SRGBColorSpace, Vector3,
} from 'three'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'
import { formatResult, tickLevels } from '../core/units.js'

const PILL_HEIGHT = 30 // css px
const FORWARD = new Vector3(0, 0, 1)
const overlay = (extra) => ({ color: 0xffffff, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, ...extra })

class Pill {
  constructor() {
    this.canvas = document.createElement('canvas')
    this.sprite = new Sprite(new SpriteMaterial(overlay()))
    this.sprite.renderOrder = 30
    this.text = ''
    this.width = 0
  }

  setText(text) {
    if (text === this.text) return
    this.text = text
    const k = 3, c = this.canvas.getContext('2d'), font = `600 ${16 * k}px -apple-system, system-ui, sans-serif`
    c.font = font
    this.width = Math.ceil(c.measureText(text).width / k) + 24
    this.canvas.width = this.width * k
    this.canvas.height = PILL_HEIGHT * k
    c.fillStyle = 'rgba(255,255,255,.96)'
    c.beginPath()
    c.roundRect(0, 0, this.canvas.width, this.canvas.height, (PILL_HEIGHT * k) / 2)
    c.fill()
    c.font = font
    c.fillStyle = '#111'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(text, this.canvas.width / 2, this.canvas.height / 2 + k)
    // The size changed, so the GPU texture has to be recreated.
    this.sprite.material.map?.dispose()
    this.sprite.material.map = new CanvasTexture(this.canvas)
    this.sprite.material.map.colorSpace = SRGBColorSpace
    this.sprite.material.needsUpdate = true
  }

  dispose() { this.sprite.material.map?.dispose(); this.sprite.material.dispose() }
}

class SegmentView {
  constructor(parent) {
    this.group = new Group()
    this.line = new Line2(new LineGeometry(), new LineMaterial(overlay({ linewidth: 3 })))
    this.line.renderOrder = 10
    this.line.frustumCulled = false
    this.pill = new Pill()
    this.ticks = []
    this.tickKey = ''
    this.group.add(this.line, this.pill.sprite)
    parent.add(this.group)
    this.parent = parent
    this.rect = null
  }

  clearTicks() {
    for (const t of this.ticks) { this.group.remove(t); t.geometry.dispose(); t.material.dispose() }
    this.ticks = []
  }

  // One LineSegments2 per graduation level, all on one side of the line and flat on the surface.
  buildTicks(a, b, normal, scale, units) {
    const key = [a.x, a.y, a.z, b.x, b.y, b.z].map((v) => v.toFixed(3)).join() + scale + units
    if (key === this.tickKey) return
    this.tickKey = key
    this.clearTicks()
    const length = a.distanceTo(b)
    const along = b.clone().sub(a).normalize()
    const side = new Vector3().crossVectors(normal, along)
    if (side.lengthSq() < 0.01) side.crossVectors(Math.abs(along.y) < 0.9 ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0), along)
    side.normalize()
    const levels = tickLevels(units)
    levels.forEach(({ step, size }, level) => {
      const positions = []
      const spacing = step / scale, count = Math.min(4000, Math.floor(length / spacing + 1e-6))
      const skip = level ? Math.round(levels[level - 1].step / step) : 0
      for (let i = 0; i <= count; i++) {
        if (skip && i % skip === 0) continue
        const p = a.clone().addScaledVector(along, i * spacing), q = p.clone().addScaledVector(side, size / scale)
        positions.push(p.x, p.y, p.z, q.x, q.y, q.z)
      }
      if (!positions.length) return
      const mesh = new LineSegments2(
        new LineSegmentsGeometry().setPositions(positions),
        new LineMaterial(overlay({ linewidth: level ? 1.2 : 1.8, opacity: 0 })),
      )
      mesh.userData.level = level
      mesh.renderOrder = 9
      mesh.frustumCulled = false
      this.ticks.push(mesh)
      this.group.add(mesh)
    })
  }

  update({ a, b, normal, meters, exact, units, scale, view, tickDistances }) {
    this.line.visible = a.distanceToSquared(b) > 1e-8
    this.line.geometry.setPositions([a.x, a.y, a.z, b.x, b.y, b.z])
    const length = a.distanceTo(b)

    if (tickDistances) {
      const t = length ? Math.max(0, Math.min(1, view.position.clone().sub(a).dot(b.clone().sub(a)) / length ** 2)) : 0
      const range = a.clone().lerp(b, t).distanceTo(view.position) * scale
      if (range < tickDistances[0]) this.buildTicks(a, b, normal, scale, units)
      for (const mesh of this.ticks) {
        const target = range < tickDistances[mesh.userData.level] ? 1 : 0
        mesh.material.opacity += (target - mesh.material.opacity) * 0.2
        mesh.visible = mesh.material.opacity > 0.02
      }
    }

    this.pill.setText(formatResult(meters, units, exact))
    const sprite = this.pill.sprite
    sprite.position.copy(a).lerp(b, 0.5)
    const pa = view.project(a), pb = view.project(b), mid = view.project(sprite.position)
    sprite.visible = !!mid
    this.rect = null
    if (!mid) return
    const px = view.metersPerPixel(sprite.position)
    sprite.scale.set(this.pill.width * px, PILL_HEIGHT * px, 1)
    // On a short line the pill floats above it, so both ends stay visible.
    let y = mid.y
    const short = pa && pb && Math.hypot(pa.x - pb.x, pa.y - pb.y) < this.pill.width + 24
    if (short) y -= PILL_HEIGHT
    sprite.center.set(0.5, short ? -0.5 : 0.5)
    this.rect = { x: mid.x - this.pill.width / 2, y: y - PILL_HEIGHT / 2, width: this.pill.width, height: PILL_HEIGHT }
  }

  dispose() {
    this.clearTicks()
    this.line.geometry.dispose()
    this.line.material.dispose()
    this.pill.dispose()
    this.parent.remove(this.group)
  }
}

export class MeasureScene {
  constructor(scene, config) {
    this.config = config
    this.group = new Group()
    scene.add(this.group)
    this.segments = new Map()
    this.dots = []
    this.live = null
    this.dotGeometry = new SphereGeometry(1, 20, 14)
    this.dotMaterial = new MeshBasicMaterial(overlay())

    this.reticle = new Group()
    this.reticleMaterial = new MeshBasicMaterial(overlay({ side: DoubleSide }))
    const gap = 0.3
    for (let i = 0; i < 4; i++) {
      const arc = new Mesh(new RingGeometry(0.93, 1, 24, 1, (i * Math.PI) / 2 + gap / 2, Math.PI / 2 - gap), this.reticleMaterial)
      arc.renderOrder = 20
      this.reticle.add(arc)
    }
    this.centre = new Mesh(new CircleGeometry(0.09, 24), this.reticleMaterial)
    this.centre.renderOrder = 21
    this.reticle.add(this.centre)
    this.group.add(this.reticle)
  }

  makeView(camera, width, height) {
    const matrix = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    const inverse = camera.matrixWorldInverse, zoom = camera.projectionMatrix.elements[5]
    return {
      position: camera.position,
      quaternion: camera.quaternion,
      metersPerPixel: (p) => (2 * Math.max(0.01, -p.clone().applyMatrix4(inverse).z)) / (zoom * height),
      project: (p) => {
        if (p.clone().applyMatrix4(inverse).z > -0.02) return null
        const n = p.clone().applyMatrix4(matrix)
        return { x: ((n.x + 1) / 2) * width, y: ((1 - n.y) / 2) * height }
      },
    }
  }

  // hit is the smoothed surface point under the reticle (or null).
  update({ store, hit, view, showReticle }) {
    const vec = (p) => new Vector3().fromArray(p)
    const { units, scale } = store
    const alive = new Set()
    for (const s of store.segments) {
      alive.add(s.id)
      if (!this.segments.has(s.id)) this.segments.set(s.id, new SegmentView(this.group))
      this.segments.get(s.id).update({
        a: vec(s.a.position), b: vec(s.b.position), normal: vec(s.a.normal),
        meters: store.length(s.a, s.b), exact: store.calibrated, units, scale, view, tickDistances: this.config.tickDistances,
      })
    }
    for (const [id, v] of this.segments) if (!alive.has(id)) { v.dispose(); this.segments.delete(id) }

    if (store.pending && hit) {
      this.live ??= new SegmentView(this.group)
      this.live.update({
        a: vec(store.pending.position), b: vec(hit.position), normal: vec(hit.normal),
        meters: store.length(store.pending, hit), exact: store.calibrated, units, scale, view,
      })
    } else if (this.live) {
      this.live.dispose()
      this.live = null
    }

    const points = store.segments.flatMap((s) => [s.a, s.b])
    if (store.pending) points.push(store.pending)
    while (this.dots.length < points.length) {
      const dot = new Mesh(this.dotGeometry, this.dotMaterial)
      dot.renderOrder = 15
      this.dots.push(dot)
      this.group.add(dot)
    }
    this.dots.forEach((dot, i) => {
      dot.visible = i < points.length
      if (!dot.visible) return
      dot.position.fromArray(points[i].position)
      dot.scale.setScalar(5.5 * view.metersPerPixel(dot.position))
    })
    this.updateReticle(hit, view, showReticle)
  }

  updateReticle(hit, view, show) {
    this.reticle.visible = show
    const target = new Quaternion()
    if (hit) {
      this.reticle.position.fromArray(hit.position)
      target.setFromUnitVectors(FORWARD, new Vector3().fromArray(hit.normal))
    } else {
      // Nothing found: float it in front of the camera, facing the user and dimmed.
      this.reticle.position.set(0, 0, -1).applyQuaternion(view.quaternion).add(view.position)
      target.copy(view.quaternion)
    }
    this.reticle.quaternion.slerp(target, 0.25)
    this.reticle.scale.setScalar(46 * view.metersPerPixel(this.reticle.position))
    this.reticleMaterial.opacity += ((hit ? 1 : 0.4) - this.reticleMaterial.opacity) * 0.25
  }

  segmentAt(x, y) {
    const pad = 8
    for (const [id, { rect: r }] of this.segments) {
      if (r && x > r.x - pad && x < r.x + r.width + pad && y > r.y - pad && y < r.y + r.height + pad) return id
    }
    return null
  }

  dispose() {
    for (const v of this.segments.values()) v.dispose()
    this.live?.dispose()
    this.reticle.children.forEach((m) => m.geometry.dispose())
    this.dotGeometry.dispose()
    this.dotMaterial.dispose()
    this.reticleMaterial.dispose()
    this.group.removeFromParent()
  }
}
