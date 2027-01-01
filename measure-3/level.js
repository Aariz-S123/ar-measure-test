// Spirit level from the gravity sensor.
import { isIOS } from './ar/index.js'

export async function requestMotionPermission() {
  if (typeof window.DeviceMotionEvent?.requestPermission !== 'function') return true
  return (await DeviceMotionEvent.requestPermission().catch(() => 'denied')) === 'granted'
}

// Edge mode: rotation from the nearest upright/sideways position. Flat mode: tilt from horizontal.
export function readLevel(x, y, z) {
  const g = Math.hypot(x, y, z) || 1
  const deg = 180 / Math.PI
  if (Math.abs(z) / g > 0.8) {
    return { flat: true, angle: Math.acos(Math.min(1, Math.abs(z) / g)) * deg, roll: 0, dx: x / g, dy: y / g }
  }
  const roll = Math.atan2(-x, y) * deg
  return { flat: false, angle: Math.abs(roll - Math.round(roll / 90) * 90), roll, dx: 0, dy: 0 }
}

export function startLevel(panel) {
  const horizon = panel.querySelector('.wm-horizon')
  const value = panel.querySelector('.wm-level-value')
  const bubble = panel.querySelector('.wm-bubble')
  const sign = isIOS() ? -1 : 1 // iOS reports gravity with the opposite sign
  const s = [0, 9.8, 0]
  value.textContent = '–'
  const onMotion = ({ accelerationIncludingGravity: a }) => {
    if (a?.x == null) return
    ;[a.x, a.y, a.z].forEach((v, i) => { s[i] += (v * sign - s[i]) * 0.15 })
    const { flat, angle, roll, dx, dy } = readLevel(...s)
    const shown = Math.round(angle)
    panel.classList.toggle('wm-is-level', shown === 0)
    panel.classList.toggle('wm-is-flat', flat)
    value.textContent = `${shown}°`
    horizon.style.transform = `rotate(${-roll}deg)`
    // Like a real bubble, it drifts toward the higher side.
    bubble.style.transform = `translate(${dx * 260}px, ${-dy * 260}px)`
  }
  window.addEventListener('devicemotion', onMotion)
  return () => window.removeEventListener('devicemotion', onMotion)
}
