// A backend turns some AR technology into plain frames. Contract:
//
//   backend.name, backend.canCapture
//   backend.needsScale                  true when lengths need a known object to set the scale
//   await backend.prepare()             load scripts; called before the user taps Start
//   await backend.start(ctx)            called inside the Start tap (iOS permission prompts need it)
//       ctx = { root, feedCanvas, renderer, scene, onFrame, onReset, onEnd, onError }
//   backend.stop()
//
// Every frame it calls ctx.onFrame({ time, status, position, quaternion, projection, findHit, createAnchor?, resolveAnchor? }):
//   status      'initializing' | 'limited' | 'normal'
//   position    [x,y,z] metres, +Y up     quaternion [x,y,z,w]     projection 16 numbers, column major
//   findHit(extend) -> { position, normal, distance, createAnchor?(position) } at the screen centre, or null
//               extend: a measurement is open, so the last surface may continue across blank areas
//   resolveAnchor(anchor) -> updated [x,y,z] or null
// ctx.onReset() means the world origin or scale restarted, so old points are invalid.
import { createWebXRBackend } from './webxr.js'
import { createEighthWallBackend } from './eighthwall.js'
import { createDemoBackend } from './demo.js'

export const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export async function chooseBackend(config) {
  const make = { webxr: createWebXRBackend, eighthwall: createEighthWallBackend, demo: createDemoBackend }
  if (config.backend !== 'auto') {
    if (!make[config.backend]) throw new Error(`Unknown backend "${config.backend}"`)
    return make[config.backend](config)
  }
  if (isIOS() && (window.vlaunchStatus || config.variantLaunchKey)) return createWebXRBackend(config)
  if (await navigator.xr?.isSessionSupported('immersive-ar').catch(() => false)) return createWebXRBackend(config)
  if (isIOS() || /Android/.test(navigator.userAgent)) return createEighthWallBackend(config)
  return createDemoBackend(config)
}

export function loadScript(src, attributes = {}) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script')
    for (const [name, value] of Object.entries(attributes)) script.setAttribute(name, value)
    script.onload = resolve
    script.onerror = () => { script.remove(); reject(new Error('Could not download the AR engine. Check your connection.')) }
    script.src = src
    document.head.append(script)
  })
}
