// What only the long ship models have: parts that are skipped when they are out of sight or too fine to see,
// haze over true distance, and a few things on the water beside them that show their scale.
import { Box3, BoxGeometry, Color, CylinderGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Vector3 } from 'three'
import { haze, showFine } from '../core/quay.js'

const POST = 0.045 // metres: the railing posts are the finest parts
const PERSON = 1.7 // metres tall
const HAZE = [0.0014, 30, 0.22] // the same numbers as haze() in core/quay.js
const AIR = new Color('#c3d1d5')
const RAIL = 120 // metres of railing along the quay edge

export const isShip = (body) => body.userData.length > 0 && body.userData.beam > 0

export class ShipParts {
  constructor(scene, body, loader, files) {
    this.length = body.userData.length
    this.beam = body.userData.beam
    this.files = files
    this.loader = loader
    this.uniforms = { uHaze: { value: 0 }, uMetres: { value: 1 }, uDim: { value: 1 }, uAir: { value: new Color() } }
    scene.updateMatrixWorld(true)
    this.parts = body.children.map((node) => ({ node, fine: node.name.startsWith('fine'), box: new Box3().setFromObject(node) }))
    this.materials = new Set()
    body.traverse((m) => { if (m.isMesh) { m.frustumCulled = true; this.materials.add(m.material) } })
    for (const m of this.materials) this.addHaze(m)
    const take = (name) => scene.getObjectByName(name)
    this.ribbon = take('ribbon')
    this.marks = take('marks')
    this.water = take('water')
    this.beside = new Group() // kept on the viewer's side when the ship is turned round
    for (const m of [this.water, this.ribbon, this.marks]) { m.material.toneMapped = m.material.depthWrite = false; m.renderOrder = 2 }
    this.beside.add(this.water, this.marks)
    scene.add(this.beside)
    this.eye = new Vector3()
  }

  // Blends towards the colour of the air after lighting. uMetres turns drawn distance back into true metres.
  addHaze(material) {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms)
      shader.fragmentShader = `uniform float uHaze, uMetres, uDim;\nuniform vec3 uAir;\n${shader.fragmentShader.replace('#include <tonemapping_fragment>', `
        float air = uHaze * min(${HAZE[2]}, 1.0 - exp(-${HAZE[0]} * max(0.0, length(vViewPosition) * uMetres - ${HAZE[1].toFixed(1)})));
        gl_FragColor.rgb = mix(gl_FragColor.rgb, uAir, air) * uDim;
        #include <tonemapping_fragment>`)}`
    }
    material.customProgramCacheKey = () => 'ship'
  }

  addPerson() {
    if (this.person) return
    this.person = new Group()
    this.beside.add(this.person)
    const pad = new Mesh(new CylinderGeometry(0.75, 0.75, 0.03, 40).translate(0, -0.014, 0), new MeshStandardMaterial({ color: '#8b9394', roughness: 0.85 }))
    // On the harbour's water it is a floating platform, like the ones used for painting hulls.
    const raft = new Mesh(new BoxGeometry(7, 0.6, 2.8), new MeshStandardMaterial({ color: '#77716a', roughness: 0.9 }))
    pad.frustumCulled = raft.frustumCulled = false
    this.pad = pad
    this.raft = raft
    this.person.add(pad, raft)
    this.loader.load(`${this.files}person.glb`, ({ scene }) => {
      const body = scene.getObjectByName('model'), size = new Box3().setFromObject(body).getSize(new Vector3())
      scene.scale.setScalar(PERSON / size.y)
      scene.traverse((m) => { if (m.isMesh) { m.frustumCulled = false; if (m.name === 'shadow') m.visible = false } })
      this.person.add(scene)
      this.body = scene
      if (this.disposed) this.free()
    }, undefined, (error) => console.error('[measure]', error))
  }

  // A plain metal railing on the quay edge.
  addRail() {
    if (this.rail) return
    this.rail = new Group()
    const metal = new MeshStandardMaterial({ color: '#8d9395', roughness: 0.45, metalness: 0.35 })
    const count = RAIL / 2 + 1, posts = new InstancedMesh(new CylinderGeometry(0.028, 0.028, 1.05, 8).translate(0, 0.525, 0), metal, count)
    for (let i = 0; i < count; i++) posts.setMatrixAt(i, new Matrix4().makeTranslation(2 * i - RAIL / 2 + 0.9, 0, 0))
    this.rail.add(posts)
    for (const [y, r] of [[1.05, 0.03], [0.7, 0.016], [0.35, 0.016]]) this.rail.add(new Mesh(new CylinderGeometry(r, r, RAIL, 8).rotateZ(Math.PI / 2).translate(0, y, 0), metal))
    for (const m of this.rail.children) m.frustumCulled = false
    this.beside.add(this.rail)
  }

  // harbour: null, or { edge: metres from the ship's middle to the quay edge }
  // show: 'person' | 'marks' | other, stretch: this ship's length over the model's,
  // eye: the viewer seen from the model, in model metres, pixels: screen height, zoom: the projection's up factor
  update({ real, turned, show, water, harbour, stretch, eye, pixels, zoom, metres, air, dim }) {
    this.ribbon.visible = real && !harbour
    this.beside.visible = real
    this.beside.rotation.y = turned ? Math.PI : 0
    this.water.visible = water && !harbour
    // These keep their own true size beside a longer or shorter ship.
    this.marks.visible = show === 'marks'
    this.marks.scale.setScalar(1 / stretch)
    this.marks.position.z = (this.beam / 2) * (1 - 1 / stretch)
    if (real && show === 'person') this.addPerson()
    if (this.person) {
      this.person.visible = show === 'person'
      this.person.scale.setScalar(1 / stretch)
      this.person.position.z = this.beam / 2 + 2 / stretch
      this.pad.visible = !harbour
      this.raft.visible = !!harbour
      if (this.body) this.body.position.y = harbour ? 0.3 : 0
    }
    if (real && harbour) this.addRail()
    if (this.rail) {
      this.rail.visible = !!harbour
      this.rail.scale.setScalar(1 / stretch)
      if (harbour) this.rail.position.z = harbour.edge / stretch + 0.15 / stretch
    }
    this.uniforms.uHaze.value = real ? 1 : 0
    this.uniforms.uMetres.value = metres
    this.uniforms.uDim.value = dim
    this.uniforms.uAir.value.copy(AIR).multiplyScalar(air)
    this.eye.fromArray(eye)
    for (const part of this.parts) if (part.fine) part.node.visible = part.on = showFine(POST, part.box.distanceToPoint(this.eye), pixels, zoom, part.on)
  }

  // For the test report: which parts are in use, and how much haze each end gets.
  report(ends) { return { fineParts: this.parts.filter((p) => p.fine && p.on).length, haze: ends.map((d) => +haze(d).toFixed(3)) } }

  free() {
    this.disposed = true
    for (const group of [this.person, this.rail]) group?.traverse((m) => { m.geometry?.dispose(); m.material?.map?.dispose(); m.material?.dispose() })
  }
}
