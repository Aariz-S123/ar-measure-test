// Simulated room for desktops and automated tests. It feeds noisy feature points through the same
// SurfaceTracker as the iPhone path. Drag to look, scroll or W/A/S/D to move.
import {
  BoxGeometry, DirectionalLight, Euler, Group, HemisphereLight, Mesh, MeshLambertMaterial,
  PerspectiveCamera, PlaneGeometry, Raycaster, Vector3,
} from 'three'
import { SurfaceTracker } from '../core/planes.js'

export function createDemoBackend(config) {
  let stop = () => {}
  return {
    name: 'demo',
    canCapture: true,
    needsScale: true, // so the scale step can be tried on a computer
    scanHint: 'Starting demo room',
    async prepare() {},

    async start({ root, scene, onFrame }) {
      const room = new Group()
      const solid = (geometry, color, x, y, z) => {
        const mesh = new Mesh(geometry, new MeshLambertMaterial({ color }))
        mesh.position.set(x, y, z)
        room.add(mesh)
        return mesh
      }
      solid(new PlaneGeometry(6, 6), 0x8a6f55, 0, 0, 0).rotation.x = -Math.PI / 2
      solid(new PlaneGeometry(6, 3), 0x9aa7ad, 0, 1.5, -2)
      solid(new BoxGeometry(1.2, 0.75, 0.6), 0x6b4a32, 0, 0.375, -1.5) // table: 1.2 m wide, 0.75 m high
      solid(new BoxGeometry(0.9, 0.6, 0.02), 0x31566b, 0, 1.5, -1.99) // picture: 90 x 60 cm
      room.add(new HemisphereLight(0xffffff, 0x777777, 2.2))
      const sun = new DirectionalLight(0xffffff, 1.4)
      sun.position.set(2, 3, 2)
      room.add(sun)
      scene.add(room)
      room.updateMatrixWorld(true)

      const camera = new PerspectiveCamera(60, 1, 0.01, 100)
      const look = new Euler(0, 0, 0, 'YXZ')
      camera.position.set(0, 1.5, 0)
      const caster = new Raycaster(), tracker = new SurfaceTracker(config), direction = new Vector3()
      const abort = new AbortController(), { signal } = abort
      const keys = new Set()
      let last = null
      const forward = (amount) => camera.position.addScaledVector(new Vector3(0, 0, -1).applyQuaternion(camera.quaternion), amount)

      root.addEventListener('pointerdown', (e) => { if (!e.target.closest('button,input,dialog,.wm-sheet')) last = e }, { signal })
      window.addEventListener('pointerup', () => { last = null }, { signal })
      window.addEventListener('pointermove', (e) => {
        if (!last) return
        look.y += (e.clientX - last.clientX) * 0.0025
        look.x = Math.max(-1.5, Math.min(1.5, look.x + (e.clientY - last.clientY) * 0.0025))
        last = e
      }, { signal })
      root.addEventListener('wheel', (e) => forward(-e.deltaY * 0.0008), { signal, passive: true })
      window.addEventListener('keydown', (e) => { if (!e.target.closest?.('input')) keys.add(e.key.toLowerCase()) }, { signal })
      window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()), { signal })

      // Lets tests aim precisely: element.dispatchEvent(new CustomEvent('wm-demo-aim', { detail: { from, at } }))
      root.addEventListener('wm-demo-aim', ({ detail }) => {
        if (detail.from) camera.position.fromArray(detail.from)
        camera.lookAt(new Vector3().fromArray(detail.at))
        look.setFromQuaternion(camera.quaternion, 'YXZ')
      }, { signal })

      let id = 0, handle = 0
      const started = performance.now()
      const loop = () => {
        handle = requestAnimationFrame(loop)
        const time = performance.now()
        if (keys.has('w')) forward(0.015)
        if (keys.has('s')) forward(-0.015)
        if (keys.has('a')) camera.translateX(-0.015)
        if (keys.has('d')) camera.translateX(0.015)
        camera.quaternion.setFromEuler(look)
        camera.aspect = root.clientWidth / Math.max(1, root.clientHeight)
        camera.updateProjectionMatrix()
        camera.updateMatrixWorld()
        for (let i = 0; i < 6; i++) {
          direction.set((Math.random() - 0.5) * 0.7, (Math.random() - 0.5) * 0.7, -1).normalize().applyQuaternion(camera.quaternion)
          caster.set(camera.position, direction)
          const seen = caster.intersectObjects(room.children, false)[0]
          if (seen) tracker.add(id++ % 500, seen.point.toArray().map((v) => v + (Math.random() - 0.5) * 0.008), time)
        }
        direction.set(0, 0, -1).applyQuaternion(camera.quaternion)
        const ray = { origin: camera.position.toArray(), direction: direction.toArray() }
        const ready = time - started > 700
        onFrame({
          time,
          status: ready ? 'normal' : 'initializing',
          position: ray.origin,
          quaternion: camera.quaternion.toArray(),
          projection: camera.projectionMatrix.elements,
          findHit: (extend) => (ready ? tracker.hit(ray, time, { extend }) : null),
        })
      }
      loop()
      stop = () => { cancelAnimationFrame(handle); abort.abort(); scene.remove(room) }
    },
    stop() { stop() },
  }
}
