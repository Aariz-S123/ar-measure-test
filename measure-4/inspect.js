// The screen while standing beside a ship at real size: a name, a small map of where you are along it, and three buttons.
// The measuring buttons are only hidden, so everything is as it was after leaving.
import { formatBig } from './core/compare.js'
import { depthRange, fromShip, gazeStation, RANGES, stationOf, sweep } from './core/quay.js'

export const INSPECT = `
  <div class="wm-ship" hidden>
    <p class="wm-ship-name"></p>
    <div class="wm-profile" role="img" aria-label="Where you stand along the ship"><div>
      <svg viewBox="0 0 140 24" width="140" height="24" aria-hidden="true"><path d="M2 11.5 9 20H137L138.5 14.5 133 14 131 12 129 9.5 126 9 124 6.5H94L92 3H85L82 6.5H46L41 2 40 6.5H25L18 9 12 12.5Z"/></svg>
      <i class="wm-profile-gaze"></i><i class="wm-profile-you"></i>
    </div></div>
    <p class="wm-ship-far" hidden></p>
    <div class="wm-ship-row">
      <button data-do="ship-move">Move</button>
      <button data-do="resize-ship">Scale model</button>
      <button data-do="ship-more" aria-label="More choices">•••</button>
    </div>
  </div>`

const SHOW = { person: 'Person', marks: 'Metre marks', far: 'Distances', none: 'None' }
const NAMES = { close: 'Close', quay: 'Quay', harbour: 'Across harbour' }
const AROUND = { harbour: 'Harbour', room: 'Your room' }
const KEEP = 15000 // ms of positions kept in memory for the test report

export class Inspector {
  constructor(root, config) {
    this.box = root.querySelector('.wm-ship')
    this.root = root
    this.config = config
    this.aside = { show: 'person', water: false, around: 'harbour' }
    this.trail = []
    this.next = 0
  }

  find(name) { return this.box.querySelector(name) }

  show(on, moving) {
    if (this.on !== on) {
      this.on = on
      this.box.hidden = !on
      this.root.classList.toggle('wm-inspect', on)
      if (!on) this.trail = []
    }
    const button = this.find('[data-do="ship-move"]'), text = moving ? 'Cancel' : 'Move'
    if (button.textContent !== text) button.textContent = text
    button.setAttribute('aria-pressed', moving)
  }

  // Ten times a second is plenty for the map.
  update({ time, item, quay, position, eye, forward, scale, units, state }) {
    if (!this.on || time < this.next) return
    this.next = time + 100
    const ship = { ...quay, origin: position }, at = stationOf(eye, ship, scale), gaze = gazeStation(eye, forward, ship, scale)
    const name = `${item.name} · 1:1 · ${formatBig(item.value, units)}`
    if (this.find('.wm-ship-name').textContent !== name) this.find('.wm-ship-name').textContent = name
    // The map matches the view: its left end is the end of the ship on the viewer's left.
    const place = (v) => `${(ship.turned ? 1 - v : v) * 100}%`
    this.find('svg').style.transform = ship.turned ? 'scaleX(-1)' : ''
    this.find('.wm-profile-you').style.left = place(at)
    const line = this.find('.wm-profile-gaze')
    line.hidden = gaze === null
    if (gaze !== null) line.style.left = place(gaze)
    const far = this.find('.wm-ship-far')
    far.hidden = this.aside.show !== 'far'
    far.textContent = `Along hull · bow ${formatBig(at * ship.length, units)} · stern ${formatBig((1 - at) * ship.length, units)}`
    this.trail.push({ time: Math.round(time), ...state() })
    while (this.trail[0].time < time - KEEP) this.trail.shift()
  }

  // The choices behind •••. go: { change(what), copy() }
  sheet(quay, units, go) {
    const pick = (name, all, now) => `<div class="wm-segmented" role="group" aria-label="${name}">${Object.entries(all).map(([id, text]) => `<button data-pick="${name}" data-id="${id}" aria-pressed="${id === now}">${text}</button>`).join('')}</div>`
    const range = Object.keys(RANGES).find((id) => RANGES[id] === quay.range)
    return {
      html: `<h2>Beside the ship</h2>
        <h3>Around you</h3>${pick('around', AROUND, this.aside.around)}
        <h3>Show for scale</h3>${pick('show', SHOW, this.aside.show)}
        <h3>How far away</h3>${pick('range', Object.fromEntries(Object.entries(NAMES).map(([id, n]) => [id, `${n}<br>${formatBig(RANGES[id], units)}`])), range)}
        ${this.aside.around === 'room' ? `<button class="wm-quiet" data-pick="water" aria-pressed="${this.aside.water}">${this.aside.water ? 'Hide the water' : 'Show some water'}</button>` : ''}
        <button class="wm-quiet" data-pick="turn">Turn the ship round</button>
        <button class="wm-quiet" data-pick="report">Test report</button>
        <pre class="wm-report" hidden></pre>`,
      bind: (sheet) => {
        sheet.querySelectorAll('[data-pick]').forEach((b) => {
          b.onclick = () => {
            const { pick: what, id } = b.dataset
            if (what === 'report') {
              const box = sheet.querySelector('.wm-report')
              box.hidden = false
              box.textContent = JSON.stringify(go.report(), null, 1)
              navigator.clipboard?.writeText(JSON.stringify({ ...go.report(), trail: this.trail })).then(() => { b.textContent = 'Copied' }, () => {})
              return
            }
            if (what === 'show') this.aside.show = id
            if (what === 'around') this.aside.around = id
            if (what === 'water') this.aside.water = !this.aside.water
            go.change(what, RANGES[id])
          }
        })
      },
    }
  }
}

// Plain numbers to check that the ship is where and as big as it should be.
export function shipReport({ item, around, quay, position, eye, scale, projection, drawn, model, backend, tracking, build, calls, triangles }) {
  const ship = { ...quay, origin: position }, [x, y, z] = fromShip(eye, ship, scale), round = (v, n = 2) => +v.toFixed(n)
  const unit = drawn.unit * scale, ends = [-0.5, 0.5].map((s) => Math.hypot(s * ship.length - x, y, z)), { near, far } = depthRange(projection)
  return {
    build, tracking: `${backend}, ${tracking}`, id: item.id, mode: '1:1',
    lengthMetres: round(model.length * unit * item.stretch, 3), beamMetres: round(model.beam * unit * item.stretch, 3),
    phoneAboveWater: round(y), floor: quay.guessed ? 'guessed' : 'found', around, sideAt: round(z - ship.beam / 2), stationFromBow: round(stationOf(eye, ship, scale) * ship.length),
    endsAt: ends.map((v) => round(v)), turnBetweenEnds: round((sweep(eye, ship, scale) * 180) / Math.PI, 1),
    drawnAt: { nearer: round(1 / drawn.k, 3), near: round(near, 3), far: Number.isFinite(far) ? round(far, 1) : 'none', furthestDrawn: round((Math.max(...ends) * drawn.k) / scale) },
    ...model.report(ends), drawCalls: calls, triangles,
  }
}
