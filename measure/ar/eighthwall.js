// iPhone Safari (and Android without WebXR): 8th Wall SLAM at absolute (metre) scale.
// The engine supplies camera pose + feature points; SurfaceTracker turns those into surfaces.
/* global XR8 */
import { Quaternion, Vector3 } from 'three'
import { SurfaceTracker } from '../core/planes.js'
import { requestMotionPermission } from '../level.js'
import { loadScript } from './index.js'

const MODULE = 'web-measure'

export function createEighthWallBackend(config) {
  let loading = null
  let running = false
  let cleanup = () => {}

  async function load() {
    if (!window.XR8) {
      const ready = new Promise((resolve) => window.addEventListener('xrloaded', resolve, { once: true }))
      await loadScript(config.engineUrl, { crossorigin: 'anonymous', 'data-preload-chunks': 'slam' })
      if (!window.XR8) await ready
    }
    await XR8.loadChunk('slam')
  }

  return {
    name: 'eighthwall',
    canCapture: true,
    needsScale: true, // its metres are an estimate that can be far off
    scanHint: 'Slowly push your phone forward, then pull it back',

    prepare() {
      loading ??= load().catch((error) => { loading = null; throw error })
      return loading
    },

    async start({ root, feedCanvas, onFrame, onReset, onError }) {
      // Ask while the tap is still fresh; the engine's own request then succeeds silently.
      if (!(await requestMotionPermission())) {
        throw new Error('Motion access was blocked. Close this tab, reopen the page and tap Allow.')
      }
      const tracker = new SurfaceTracker({ ...config, minRange: 0.01, maxRange: 50 }) // the scale is not known yet
      const direction = new Vector3()
      const rotation = new Quaternion()
      let frame = null
      let wasNormal = false

      const fit = () => {
        const ratio = Math.min(devicePixelRatio || 1, 2)
        const width = Math.round(root.clientWidth * ratio), height = Math.round(root.clientHeight * ratio)
        if (!width || (feedCanvas.width === width && feedCanvas.height === height)) return
        feedCanvas.width = width
        feedCanvas.height = height
      }
      fit()
      const observer = new ResizeObserver(fit)
      observer.observe(root)
      cleanup = () => observer.disconnect()

      XR8.XrController.configure({ scale: 'absolute', enableWorldPoints: true, disableWorldTracking: false })
      XR8.addCameraPipelineModules([
        XR8.GlTextureRenderer.pipelineModule(),
        XR8.XrController.pipelineModule(),
        {
          name: MODULE,
          onStart() {
            XR8.XrController.updateCameraProjectionMatrix({
              origin: { x: 0, y: 1.4, z: 0 },
              facing: { w: 1, x: 0, y: 0, z: 0 },
            })
          },
          onUpdate({ processCpuResult }) {
            const reality = processCpuResult?.reality
            if (!reality?.intrinsics || !reality.rotation) { frame = null; return }
            const time = performance.now()
            const { position: p, rotation: q, trackingStatus, trackingReason } = reality
            const initializing = trackingReason === 'INITIALIZING' || trackingStatus === 'UNSPECIFIED'
            const status = trackingStatus === 'NORMAL' ? 'normal' : initializing ? 'initializing' : 'limited'

            if (initializing && wasNormal) { tracker.reset(); onReset(); wasNormal = false }
            if (status === 'normal') {
              wasNormal = true
              for (const point of reality.worldPoints || []) {
                tracker.add(point.id, [point.position.x, point.position.y, point.position.z], time)
              }
            }
            rotation.set(q.x, q.y, q.z, q.w)
            direction.set(0, 0, -1).applyQuaternion(rotation)
            const ray = { origin: [p.x, p.y, p.z], direction: direction.toArray() }
            frame = {
              time,
              status,
              position: ray.origin,
              quaternion: rotation.toArray(),
              projection: reality.intrinsics,
              // Lazy: only the app knows whether a measurement is open.
              findHit: (extend) => (status === 'normal' ? tracker.hit(ray, time, { extend }) : null),
            }
          },
          // Runs after GlTextureRenderer has drawn the camera image, so captures stay in sync.
          onRender() { if (frame) onFrame(frame) },
          onCameraStatusChange({ status, reason }) {
            if (status !== 'failed') return
            onError(new Error(reason === 'DENY_CAMERA'
              ? 'Camera access was blocked. Allow Camera for this site in Settings, then reload.'
              : `The rear camera could not start (${reason || 'unknown reason'}). Close other apps using it and try again.`))
          },
          onException(error) {
            onError(error?.type === 'permission'
              ? new Error('Camera and motion access are both needed. Close this tab, reopen the page and tap Allow.')
              : error instanceof Error ? error : new Error(String(error?.message || error)))
          },
        },
      ])
      running = true
      XR8.run({ canvas: feedCanvas, allowedDevices: XR8.XrConfig.device().MOBILE })
    },

    stop() {
      cleanup()
      if (!running) return
      running = false
      XR8.stop()
      XR8.clearCameraPipelineModules()
    },
  }
}
