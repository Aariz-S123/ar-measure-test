// WebXR: Chrome on Android (ARCore), or iPhone via Variant Launch (ARKit).
// The platform detects planes itself, so hits and anchors come straight from it.
import { Matrix4, Quaternion, Vector3 } from 'three'
import { isIOS, loadScript } from './index.js'

export function createWebXRBackend(config) {
  let launch = null
  let session = null
  let stopping = false
  let loading = null

  async function load() {
    if (!isIOS() || !(window.vlaunchStatus || config.variantLaunchKey)) return
    // Variant asks for its script to come first in the page. Such a page stores the result in
    // window.vlaunchStatus; otherwise the script is loaded here.
    const status = window.vlaunchStatus
      || new Promise((resolve) => window.addEventListener('vlaunch-initialized', (e) => resolve(e.detail), { once: true }))
    if (!window.vlaunchStatus) await loadScript(`https://launchar.app/sdk/v1?key=${encodeURIComponent(config.variantLaunchKey)}`)
    launch = await Promise.race([status, new Promise((_, reject) => {
      setTimeout(() => reject(new Error('The ARKit launcher did not respond. Check the Variant Launch key and authorised domain.')), 15000)
    })])
  }

  return {
    name: 'webxr',
    canCapture: false, // browsers do not expose the WebXR camera image
    scanHint: 'Move your phone slowly to find a surface',

    prepare() {
      loading ??= load().catch((error) => { loading = null; throw error })
      return loading
    },

    // Returns false when it navigated to the App Clip instead of starting here.
    async start({ root, renderer, onFrame, onReset, onEnd }) {
      if (launch?.launchRequired) { window.VLaunch.launch(); return false }
      if (!navigator.xr) throw new Error(`AR is not available here (${launch?.webXRStatus || 'no WebXR'}, ${launch?.browser || 'unknown browser'}).`)
      stopping = false
      session = await navigator.xr.requestSession('immersive-ar', {
        requiredFeatures: ['local', 'hit-test'],
        optionalFeatures: ['dom-overlay', 'anchors'],
        domOverlay: { root },
      })
      // The 3D canvas must sit beside the overlay, not inside it.
      const canvas = renderer.domElement, home = canvas.parentNode, next = canvas.nextSibling
      canvas.classList.add('wm-xr-canvas')
      root.before(canvas)
      // On iPhone the camera is drawn behind the page, so nothing may cover it.
      document.documentElement.classList.add('wm-xr-page')
      renderer.xr.enabled = true
      renderer.xr.setReferenceSpaceType('local')
      await renderer.xr.setSession(session)
      const space = renderer.xr.getReferenceSpace()
      const viewer = await session.requestReferenceSpace('viewer')
      const source = await session.requestHitTestSource({ space: viewer })
      space.addEventListener?.('reset', onReset)

      const matrix = new Matrix4(), rotation = new Quaternion(), position = new Vector3(), scale = new Vector3()
      session.addEventListener('end', () => {
        renderer.setAnimationLoop(null)
        renderer.xr.enabled = false
        document.documentElement.classList.remove('wm-xr-page')
        // Wait: Variant Launch moves the canvas back itself first.
        setTimeout(() => {
          canvas.classList.remove('wm-xr-canvas')
          home.insertBefore(canvas, next)
        })
        session = null
        if (!stopping) onEnd()
      }, { once: true })

      let found = false, firstPose = 0
      const wanted = [] // anchors can only be made while a frame is active
      const createAnchor = ([x, y, z]) => new Promise((resolve, reject) => wanted.push({ x, y, z, resolve, reject }))
      renderer.setAnimationLoop((time, xrFrame) => {
        const pose = xrFrame?.getViewerPose(space)
        if (!pose) return
        for (const { x, y, z, resolve, reject } of wanted.splice(0)) {
          if (xrFrame.createAnchor) xrFrame.createAnchor(new XRRigidTransform({ x, y, z }), space).then(resolve, reject)
          else reject(new Error('Anchors are not supported'))
        }
        const { position: p, orientation: q } = pose.transform
        firstPose ||= time
        let hit = null
        const result = xrFrame.getHitTestResults(source)[0]
        const hitPose = result?.getPose(space)
        if (hitPose) {
          matrix.fromArray(hitPose.transform.matrix).decompose(position, rotation, scale)
          const normal = new Vector3(0, 1, 0).applyQuaternion(rotation)
          const distance = position.distanceTo(p)
          if (distance >= config.minRange && distance <= config.maxRange) {
            found = true
            hit = {
              position: position.toArray(),
              normal: normal.toArray(),
              distance,
              createAnchor,
            }
          }
        }
        onFrame({
          time: performance.now(),
          // Tracking works without a surface too, for example when aiming at a screen.
          status: pose.emulatedPosition ? 'limited' : found || time - firstPose > 3000 ? 'normal' : 'initializing',
          position: [p.x, p.y, p.z],
          quaternion: [q.x, q.y, q.z, q.w],
          projection: pose.views[0].projectionMatrix,
          findHit: () => hit,
          createAnchor,
          // Follows an anchor as ARCore/ARKit refines its map.
          resolveAnchor: (anchor) => {
            const a = xrFrame.trackedAnchors?.has(anchor) && xrFrame.getPose(anchor.anchorSpace, space)
            return a ? [a.transform.position.x, a.transform.position.y, a.transform.position.z] : null
          },
        })
      })
    },

    stop() {
      stopping = true
      session?.end().catch(() => {})
    },
  }
}
