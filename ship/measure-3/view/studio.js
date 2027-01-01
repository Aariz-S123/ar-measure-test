// Light for the 3D objects. The phone only reports how bright the room is, so what they reflect is always invented.
import { BackSide, BoxGeometry, Color, DirectionalLight, Mesh, MeshBasicMaterial, PMREMGenerator, Scene, SphereGeometry, Vector3 } from 'three'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'

const UP = new Vector3(0, 1, 0)

// classic: every model so far. soft: models whose file asks for it with { "look": "soft" }.
const LOOKS = {
  classic: { environment: 0.6, lamp: 1.3, colour: '#fff6ea', from: [-3, 8, 5], range: [0.35, 1.5], curve: 0.7 },
  // A phone camera brightens a dim room itself, so a dim room must not turn the object nearly black.
  soft: { environment: 0.85, lamp: 1.5, colour: '#fffaf3', from: [-4, 7, 6], range: [0.6, 1.35], curve: 0.5 },
}

// A plain, softly lit space: a wide light above, long ones at the sides to draw out curves, a paler floor, as water or a quay would be.
function softRoom() {
  const scene = new Scene(), shape = new SphereGeometry(10, 32, 24), at = shape.attributes.position, c = new Color(), colours = []
  for (let i = 0; i < at.count; i++) {
    const up = at.getY(i) / 10
    const v = up > 0 ? 0.55 + 0.5 * up : 0.27 * Math.exp(up * 2.5) + 0.33
    colours.push(...c.setRGB(v, v * 0.99, v * 0.975).toArray())
  }
  shape.setAttribute('color', new shape.attributes.position.constructor(new Float32Array(colours), 3))
  scene.add(new Mesh(shape, new MeshBasicMaterial({ vertexColors: true, side: BackSide })))
  const panel = (x, y, z, w, h, d, power) => {
    const m = new Mesh(new BoxGeometry(w, h, d), new MeshBasicMaterial({ color: new Color(power, power, power) }))
    m.position.set(x, y, z)
    scene.add(m)
  }
  panel(0, 8, 0, 7, 0.1, 5, 4)
  panel(-8, 3.4, 1, 0.1, 2.4, 9, 3)
  panel(8, 3, -1, 0.1, 1.8, 7, 2)
  panel(1, 2.6, 8.4, 8, 1.3, 0.1, 2.2)
  panel(-1, 2.6, -8.4, 8, 1.3, 0.1, 2.2)
  return scene
}

export class Studio {
  constructor(renderer, scene) {
    this.scene = scene
    this.renderer = renderer
    this.rooms = {}
    this.lamp = new DirectionalLight()
    scene.add(this.lamp)
    this.glow = {}
    this.use('classic')
  }

  use(name) {
    const look = LOOKS[name] ? name : 'classic'
    if (look === this.name) return
    this.name = look
    this.prepare(look)
    this.scene.environment = this.rooms[look].texture
    this.lamp.color.set(LOOKS[look].colour)
    this.lamp.position.fromArray(LOOKS[look].from)
    this.update(this.light, Infinity)
  }

  prepare(look) {
    if (!this.rooms[look]) { // made once, the first time it is needed
      const maker = new PMREMGenerator(this.renderer)
      const room = look === 'soft' ? softRoom() : new RoomEnvironment()
      this.rooms[look] = maker.fromScene(room, 0.03)
      room.traverse((m) => { m.geometry?.dispose(); m.material?.dispose?.() })
      maker.dispose()
    }
  }

  // light: the phone's brightness reading, where 1 is a normally lit room, or null when there is none.
  update(light, seconds = 1 / 60) {
    this.light = light
    const { environment, lamp, range, curve } = LOOKS[this.name]
    const target = light ? Math.max(range[0], Math.min(range[1], light ** curve)) : 1
    const now = this.glow[this.name] ?? 1
    // About half a second, so moving the phone does not make the object flicker.
    this.glow[this.name] = now + (target - now) * (1 - Math.exp(-seconds / (this.name === 'soft' ? 0.45 : 0.325)))
    this.scene.environmentIntensity = environment * this.glow[this.name]
    this.lamp.intensity = lamp * this.glow[this.name]
  }

  // Turns the invented light with the object, so its near side is lit the same whichever way it was placed.
  face(yaw) {
    this.scene.environmentRotation.y = yaw
    this.lamp.position.fromArray(LOOKS[this.name].from).applyAxisAngle(UP, yaw)
  }

  get gain() { return this.glow[this.name] ?? 1 }

  dispose() { for (const room of Object.values(this.rooms)) room.dispose() }
}
