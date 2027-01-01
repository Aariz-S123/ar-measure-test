// Public API:
//   import { mountMeasure } from './measure/index.js'
//   const measure = mountMeasure(element, { units: 'metric', onMeasure: ({ meters }) => {} })
//   measure.destroy()
import { PerspectiveCamera, Scene, Vector3, WebGLRenderer } from 'three'
import { DEFAULTS } from './config.js'
import { MeasureStore } from './core/store.js'
import { formatExact, formatResult, INCH } from './core/units.js'
import { steadyPoint } from './core/planes.js'
import { closestItem, compareText, formatBig, Ground, needsWarning, tapSpot } from './core/compare.js'
import { allAssets } from './core/catalogue.js'
import { buildIndex, search } from './core/search.js'
import { angleBetween, crossSights, MIN_ANGLE } from './core/sight.js'
import { chooseBackend } from './ar/index.js'
import { MeasureScene } from './view/scene.js'
import { icons } from './view/icons.js'
import { requestMotionPermission, startLevel } from './level.js'

const TEMPLATE = `
  <canvas class="wm-feed"></canvas>
  <canvas class="wm-overlay"></canvas>
  <div class="wm-hud" hidden>
    <div class="wm-top">
      <button class="wm-chip" data-do="history" aria-label="History">${icons.list}</button>
      <button class="wm-chip" data-do="clear" disabled>Clear</button>
    </div>
    <p class="wm-hint" role="status" hidden></p>
    <div class="wm-chips">
      <button class="wm-chip" data-do="smooth" aria-pressed="false">Screen or glass</button>
      <button class="wm-chip" data-do="compare-all">Objects</button>
    </div>
    <div class="wm-compare" hidden>
      <button data-do="compare-previous" aria-label="Previous comparison">‹</button>
      <button class="wm-compare-main" data-do="compare-list" aria-live="polite"><b></b><span></span></button>
      <button data-do="compare-next" aria-label="Next comparison">›</button>
    </div>
    <div class="wm-controls">
      <button class="wm-round" data-do="undo" aria-label="Undo" disabled>${icons.undo}</button>
      <button class="wm-add" data-do="add" aria-label="Add point" disabled>${icons.plus}</button>
      <button class="wm-shutter" data-do="capture" aria-label="Take picture"><i></i></button>
    </div>
  </div>
  <section class="wm-level" hidden>
    <div class="wm-horizon"></div><div class="wm-bubble"></div>
    <output class="wm-level-value">–</output>
  </section>
  <nav class="wm-tabs" hidden>
    <button data-do="tab-measure" aria-pressed="true">${icons.ruler}<span>Measure</span></button>
    <button data-do="tab-level" aria-pressed="false">${icons.level}<span>Level</span></button>
  </nav>
  <section class="wm-start">
    <h1>Measure</h1>
    <p class="wm-start-text">Point your phone at a surface and place points to measure between them. Camera and motion access stay on this device.</p>
    <button class="wm-primary" data-do="start" disabled>Loading…</button>
    <p class="wm-error" role="alert" hidden></p>
  </section>
  <div class="wm-backdrop" data-do="close-sheet" hidden></div>
  <section class="wm-sheet" role="dialog" aria-modal="true" hidden></section>`

const WORDS = { length: 'long', width: 'wide', height: 'tall' }
const escape = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

function safeStorage() {
  try { return window.localStorage } catch { return null }
}

export function mountMeasure(host, options = {}) {
  const config = { ...DEFAULTS, ...options }
  const root = document.createElement('div')
  root.className = 'wm'
  root.innerHTML = TEMPLATE
  host.append(root)
  const $ = (selector) => root.querySelector(selector)
  const button = (name) => $(`[data-do="${name}"]`)
  const items = config.catalogue ? allAssets(config.catalogue) : []
  const byId = new Map(items.map((i) => [i.id, i])), index = config.catalogue ? buildIndex(config.catalogue) : []
  const overlayCanvas = $('.wm-overlay'), feedCanvas = $('.wm-feed'), sheet = $('.wm-sheet')

  const renderer = new WebGLRenderer({ canvas: overlayCanvas, alpha: true, antialias: true, logarithmicDepthBuffer: true })
  renderer.setClearColor(0, 0)
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2))
  const scene = new Scene()
  const camera = new PerspectiveCamera(60, 1, 0.01, 100)
  camera.matrixAutoUpdate = false
  scene.add(camera)
  const view3d = new MeasureScene(scene, config)

  const store = new MeasureStore({
    storage: safeStorage(), key: config.storageKey, units: config.units, onChange: refresh,
  })

  let backend = null, running = false, destroyed = false
  let current = null // reticle hit: { position, normal, distance, createAnchor?, snapped? }
  let samples = [], status = 'initializing', lastHitTime = 0
  let sight = null, look = null, smooth = false, pin = null // two looks place a point where no surface is found
  let chosen = null // the comparison item; null until the first measurement, 'off' when hidden
  let placed = null // a spot chosen for the comparison: { id, position, normal, anchor?, ray?, level?, after }
  let ground = new Ground()
  const allowed = new Set() // objects already shown, or confirmed after the warning
  let reference = null, askedScale = false // the known object being marked to set the scale
  let capture = null, stopLevel = null, toastUntil = 0, imageUrl = ''

  const resize = () => {
    if (!renderer.xr.isPresenting && root.clientWidth) renderer.setSize(root.clientWidth, root.clientHeight, false)
  }
  const observer = new ResizeObserver(resize)
  observer.observe(root)
  resize()

  // ---------- per-frame work ----------
  function onFrame(frame) {
    status = frame.status
    if (status === 'normal' && !store.calibrated && !askedScale) { askedScale = true; openScale() }
    camera.position.fromArray(frame.position)
    camera.quaternion.fromArray(frame.quaternion)
    camera.updateMatrix()
    camera.updateMatrixWorld(true)
    camera.projectionMatrix.fromArray(frame.projection)
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()

    if (frame.resolveAnchor) {
      const points = store.segments.flatMap((s) => [s.a, s.b])
      if (store.pending) points.push(store.pending)
      if (placed?.anchor) points.push(placed)
      for (const p of points) {
        const moved = p.anchor && frame.resolveAnchor(p.anchor)
        if (moved) p.position = moved
      }
    }

    const view = view3d.makeView(camera, root.clientWidth, root.clientHeight)
    sight = status === 'normal'
      ? { origin: [...frame.position], direction: new Vector3(0, 0, -1).applyQuaternion(camera.quaternion).toArray() } : null
    pin = frame.createAnchor
    updateHit(frame, view)
    settle()

    const shot = capture
    capture = null
    view3d.update({ store, hit: current, view, showReticle: !shot, comparison: { item: comparing() && allowed.has(chosen) ? chosen : null, placed, ground } })
    renderer.render(scene, camera)
    if (shot) shot()
    updateHints(frame.time)
  }

  function updateHit(frame, view) {
    const found = frame.status === 'normal' && !look && !smooth ? frame.findHit(!!store.pending) : null
    if (!found) {
      // Ride out a few empty frames instead of flickering.
      if (frame.status !== 'normal' || frame.time - lastHitTime > 200) { current = null; samples = [] }
      return
    }
    lastHitTime = frame.time
    ground.add(found)
    samples.push({ time: frame.time, hit: found })
    samples = samples.filter((s) => frame.time - s.time < 400)

    // Smooth jitter but follow deliberate movement immediately.
    const target = new Vector3().fromArray(found.position)
    if (current && !current.snapped) {
      const before = new Vector3().fromArray(current.position)
      const moved = before.distanceTo(target) / (0.02 * found.distance)
      target.lerpVectors(before, target, Math.min(1, 0.2 + moved * 0.8))
    }
    current = { ...found, position: target.toArray(), snapped: false }

    let nearest = config.snapPixels
    const cx = root.clientWidth / 2, cy = root.clientHeight / 2
    for (const s of store.segments) {
      for (const p of [s.a, s.b]) {
        const at = view.project(new Vector3().fromArray(p.position))
        const d = at ? Math.hypot(at.x - cx, at.y - cy) : Infinity
        const isStart = store.pending && Math.hypot(...p.position.map((v, i) => v - store.pending.position[i])) < 0.0005
        if (d < nearest && !isStart) {
          nearest = d
          current = { ...found, position: [...p.position], normal: p.normal, anchor: p.anchor, snapped: true }
        }
      }
    }
  }

  function updateHints(time) {
    const noSurface = !current && time - lastHitTime > 600
    const far = look && sight && angleBetween(look, sight) >= MIN_ANGLE
    button('add').disabled = look ? !far : !(current || (sight && (smooth || noSurface)))
    button('compare-all').disabled = !!store.pending || !!look || !!reference || !items.length
    const hint = $('.wm-hint')
    if (time < toastUntil) return
    const text = status === 'initializing' ? backend.scanHint
      : status === 'limited' ? 'Tracking is weak. Slow down and aim at a detailed area'
        : look ? (far ? 'Aim at the same spot again and tap +' : 'Step sideways, still facing the same spot')
        : smooth ? 'Aim at an exact spot, like a corner, and tap +'
        : noSurface && !comparing() ? 'No surface found. Move slowly, or aim at a corner and tap +'
          : reference ? (store.pending ? `Now mark the other end of the ${reference.name}` : `Mark one end of the ${reference.name}’s long side`)
            : view3d.comparison.failed ? 'That 3D model did not load. Check your internet'
              : view3d.comparison.loading ? 'Loading the 3D model…' : view3d.comparison.hint
    if (hint.textContent !== text) hint.textContent = text
    hint.hidden = !text
  }

  function toast(text, ms = 2600) {
    toastUntil = performance.now() + ms
    $('.wm-hint').textContent = text
    $('.wm-hint').hidden = false
  }

  function refresh() {
    button('clear').disabled = store.isEmpty && !placed
    button('undo').disabled = store.isEmpty && !look && !placed
    refreshComparison()
  }

  // ---------- comparisons ----------
  const comparing = () => !store.pending && !look && !reference && (!!placed || store.segments.length > 0) && items.length > 0

  function refreshComparison() {
    const segment = store.segments.at(-1)
    $('.wm-compare').hidden = !comparing()
    if (!comparing()) return
    const meters = segment && store.length(segment.a, segment.b)
    chosen ??= segment ? closestItem(items, meters) : items[0]
    const off = chosen === 'off'
    if (!off && !needsWarning(chosen, ground.indoors)) allowed.add(chosen)
    const waiting = !off && !allowed.has(chosen)
    $('.wm-compare').classList.toggle('wm-waiting', waiting)
    $('.wm-compare b').textContent = off ? 'Compare' : `${chosen.name}, ${formatBig(chosen.value, store.units)}`
    $('.wm-compare span').textContent = off ? 'Show something famous here' : waiting ? 'Very big. Tap to place it' : segment ? compareText(chosen, meters) : 'Tap the ground to move it'
  }

  // Tracking restarted: old spots and floor heights mean nothing now.
  function forgetPlace() {
    placed = null
    allowed.clear()
    ground = new Ground()
    refresh()
  }

  function stepComparison(by) {
    const at = items.indexOf(chosen)
    chosen = items[at < 0 ? (by > 0 ? 0 : items.length - 1) : (at + by + items.length) % items.length]
    refreshComparison()
  }

  // The direction through a spot on the screen, in world space.
  function rayAt(x, y) {
    const far = new Vector3((x / root.clientWidth) * 2 - 1, 1 - (y / root.clientHeight) * 2, 0.5).unproject(camera)
    return { origin: camera.position.toArray(), direction: far.sub(camera.position).normalize().toArray() }
  }

  // A tap on the camera view stands the chosen object there. It works before any surface is found.
  function tapGround(x, y) {
    if (!items.length || store.pending || look || smooth || reference) return
    if (!chosen || chosen === 'off') { toast('Tap Objects to choose something to place'); return }
    const ray = rayAt(x, y)
    if (needsWarning(chosen, ground.indoors) && !allowed.has(chosen)) warnFirst(chosen, () => placeAlong(ray))
    else placeAlong(ray)
  }

  function placeAlong(ray, far) {
    const spot = tapSpot({ ...ray, current, floor: ground.level, scale: store.scale, far })
    placed = { id: `${Date.now()}`, ...spot, ray: { ...ray, far }, after: store.segments.length }
    if (spot.exact) fix(placed)
    navigator.vibrate?.(10)
    refresh()
  }

  // Ties the spot to the real world, so it follows when tracking corrects itself.
  function fix(spot) {
    const at = spot.position
    pin?.(at)?.then((a) => { if (spot.position === at) spot.anchor = a }, () => {})
  }

  // The real ground was found, or found to be lower: stand on it, still under the tapped spot.
  function settle() {
    const floor = ground.level
    if (!placed || placed.level === null || floor === null || (placed.exact && Math.abs(floor - placed.level) < 0.03)) return
    Object.assign(placed, tapSpot({ ...placed.ray, floor, scale: store.scale }), { anchor: null })
    fix(placed)
  }

  function warnFirst(item, then = refresh) {
    const size = `${formatBig(item.value, store.units)} ${WORDS[item.measure]}`
    openSheet(`<h2>${escape(item.name)} is ${size}</h2>
      <p>${ground.indoors ? 'You seem to be indoors. At real size it will go through the walls or ceiling.' : 'At real size it will fill your view and go through anything in the way.'}
        You will see one part at a time, so look up and swing your phone to see the rest.</p>
      <p>A big open space works best. Watch where you walk.</p>
      <button class="wm-primary" data-do="place-anyway">Place it anyway</button>
      <button class="wm-quiet" data-do="compare-all">Choose something else</button>
      <button class="wm-quiet" data-do="close-sheet">Cancel</button>`)
    button('place-anyway').onclick = () => { allowed.add(item); closeSheet(); then(); refresh() }
  }

  // Shows an object right away: where one already stands, behind the line, or on the ground ahead.
  function choose(item) {
    const show = () => {
      if (placed || store.segments.length) return
      placeAlong(rayAt(root.clientWidth / 2, root.clientHeight / 2), 4)
      toast('Tap the ground to move it', 4000)
    }
    chosen = item
    closeSheet()
    refreshComparison()
    if (needsWarning(item, ground.indoors) && !allowed.has(item)) warnFirst(item, show)
    else { show(); refresh() }
  }

  function objectRow(item) {
    const about = item.estimated ? 'about this size' : item.generic ? 'typical' : item.categoryName
    const shape = { 'stand-in': 'Real size, generic shape. ', outline: 'Real size, shown as a box. ' }[item.fidelity] || ''
    const source = item.sourceUrl ? ` Source: ${new URL(item.sourceUrl).hostname.replace('www.', '')}` : ''
    return `<li><button data-item="${item.id}" aria-pressed="${item === chosen}">${item.model ? `<img alt="" loading="lazy" src="${escape(config.comparisonFiles + item.model.image)}">` : '<i></i>'}
      <b>${escape(item.name)}</b><span>${formatBig(item.value, store.units)} ${WORDS[item.measure]}<br>${escape(about)}</span></button>
      <p>${escape(`${shape}${item.note}${item.note ? '.' : ''}${source}`)}</p></li>`
  }

  function openObjects() {
    let group = null
    openSheet(`<h2>Objects</h2>
      <input class="wm-search" type="search" placeholder="Try Titanic or 747" aria-label="Search objects" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search">
      <div class="wm-groups">${[{ id: '', name: 'All' }, ...config.catalogue.groups].map((g) => `<button data-group="${g.id}" aria-pressed="${!g.id}">${escape(g.name)}</button>`).join('')}</div>
      <ul class="wm-items"></ul>
      <button class="wm-text" data-do="compare-off">Hide the object</button>`)
    sheet.classList.add('wm-objects')
    const input = sheet.querySelector('.wm-search'), list = sheet.querySelector('.wm-items')
    const draw = () => {
      const typed = input.value.trim()
      // Nothing typed: the general objects, plus the exact ones once a group is picked.
      const found = typed ? search(index, typed, { group, limit: 20 }) : index.filter((i) => (group ? i.group === group : i.kind === 'category'))
      list.innerHTML = found.map((i) => objectRow(byId.get(i.id))).join('')
        || `<li><p role="status">Nothing called “${escape(typed)}” yet. ${group ? 'Try All, or a' : 'Try a'} general word like ship or tower.</p></li>`
    }
    input.oninput = draw
    input.onkeydown = (e) => { if (e.key === 'Enter') input.blur() }
    sheet.querySelector('.wm-groups').onclick = (e) => {
      const b = e.target.closest('[data-group]')
      if (!b) return
      group = b.dataset.group || null
      sheet.querySelectorAll('[data-group]').forEach((g) => g.setAttribute('aria-pressed', g === b))
      draw()
    }
    list.onclick = (e) => {
      const b = e.target.closest('[data-item]')
      if (b) choose(byId.get(b.dataset.item))
    }
    draw()
  }

  // ---------- actions ----------
  function addPoint() {
    if (look || !current) {
      if (!sight) return
      if (!look) { look = sight; navigator.vibrate?.(10); refresh(); return }
      const found = crossSights(look, sight)
      look = null
      refresh()
      if (!found) { toast('Those looks did not meet at one spot. Try that point again', 4000); return }
      placePoint({ ...found, createAnchor: pin })
      return
    }
    const hit = current.snapped ? current : steadyPoint(samples, performance.now()) || current
    placePoint(hit)
  }

  function placePoint(hit) {
    const point = { position: [...hit.position], normal: [...hit.normal], anchor: hit.anchor, distance: hit.distance }
    const result = store.place(point)
    if (result.type === 'ignored') return
    if (!point.anchor) hit.createAnchor?.(point.position)?.then((a) => { point.anchor = a }, () => {})
    navigator.vibrate?.(10)
    if (result.type === 'end' && reference) {
      if (store.calibrate(result.segment, reference.length)) {
        toast('Scale set. Now measure anything', 4000)
        reference = null
        refresh()
      } else {
        store.undo()
        toast('That did not work. Mark the other end again', 4000)
      }
    } else if (result.type === 'end') {
      const { a, b } = result.segment
      const meters = store.length(a, b)
      config.onMeasure?.({ id: result.segment.id, meters, label: formatResult(meters, store.units, store.calibrated), calibrated: store.calibrated, a: a.position, b: b.position })
    }
  }

  async function takePicture() {
    if (!backend.canCapture) {
      toast('Controls hidden: use your phone’s screenshot buttons', 1500)
      setTimeout(() => root.classList.add('wm-clean'), 1500)
      setTimeout(() => root.classList.remove('wm-clean'), 7000)
      return
    }
    const picture = document.createElement('canvas')
    await new Promise((resolve) => {
      // Runs in the same task as drawing, while the WebGL buffers are still readable.
      capture = () => {
        picture.width = overlayCanvas.width
        picture.height = overlayCanvas.height
        const c = picture.getContext('2d')
        c.fillStyle = '#000'
        c.fillRect(0, 0, picture.width, picture.height)
        if (backend.name !== 'demo') c.drawImage(feedCanvas, 0, 0, picture.width, picture.height)
        c.drawImage(overlayCanvas, 0, 0)
        resolve()
      }
    })
    const blob = await new Promise((resolve) => picture.toBlob(resolve, 'image/jpeg', 0.92))
    const file = new File([blob], `measure-${Date.now()}.jpg`, { type: 'image/jpeg' })
    URL.revokeObjectURL(imageUrl)
    imageUrl = URL.createObjectURL(blob)
    openSheet(`<h2>Picture</h2><img class="wm-picture" alt="Captured measurement" src="${imageUrl}">
      <button class="wm-primary" data-do="save-picture">Save or share</button>`)
    button('save-picture').onclick = async () => {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file] }).catch(() => {})
      } else {
        Object.assign(document.createElement('a'), { href: imageUrl, download: file.name }).click()
      }
    }
  }

  // ---------- sheets ----------
  function openSheet(html) {
    sheet.innerHTML = `<button class="wm-close" data-do="close-sheet" aria-label="Close">×</button>${html}`
    sheet.hidden = false
    sheet.classList.remove('wm-objects')
    sheet.scrollTop = 0
    $('.wm-backdrop').hidden = false
  }
  function closeSheet() {
    sheet.hidden = true
    $('.wm-backdrop').hidden = true
  }

  function openHistory() {
    const rows = store.history.map((h) => `<li><b>${escape(formatResult(h.meters, store.units, h.calibrated))}</b>
      <span>${formatExact(h.meters)}</span>
      <time>${escape(new Date(h.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))}</time></li>`).join('')
    openSheet(`<h2>History</h2>
      <div class="wm-segmented">
        <button data-do="units-imperial" aria-pressed="${store.units === 'imperial'}">Feet and inches</button>
        <button data-do="units-metric" aria-pressed="${store.units === 'metric'}">Metric</button>
      </div>
      ${rows ? `<ul class="wm-history">${rows}</ul><button class="wm-text" data-do="clear-history">Delete history</button>`
    : '<p>Completed measurements appear here.</p>'}`)
  }

  function openScale() {
    openSheet(`<h2>Set the scale</h2>
      <p>Lay something of known size flat on the floor or a table. Then mark both ends of its long side. This is what makes the lengths right.</p>
      <div class="wm-presets">
        <button data-reference="0.2794">US Letter paper</button>
        <button data-reference="0.297">A4 paper</button>
        <button data-reference="0.0856">Bank card (less accurate)</button>
      </div>
      <button class="wm-text" data-do="close-sheet">Skip, lengths may be very wrong</button>`)
    sheet.querySelectorAll('[data-reference]').forEach((b) => {
      b.onclick = () => {
        store.clear()
        reference = { length: +b.dataset.reference, name: b.textContent.includes('card') ? 'card' : 'paper' }
        closeSheet()
      }
    })
  }

  function openSegment(id) {
    const segment = store.segments.find((s) => s.id === id)
    if (!segment) return
    const metric = store.units === 'metric'
    const meters = store.length(segment.a, segment.b)
    const away = [segment.a, segment.b].map((p) => `${(p.distance * store.scale).toFixed(2)} m`).join(' and ')
    openSheet(`<h2>${escape(formatResult(meters, store.units, store.calibrated))}</h2>
      <p class="wm-exact">${formatExact(meters)}</p>
      <p class="wm-exact">Phone was ${away} from the ends. Scale correction ×${store.scale.toFixed(2)}.</p>
      ${store.calibrated ? '' : '<button class="wm-primary" data-do="set-scale">Set the scale</button>'}
      <h3>Calibrate</h3>
      <p>If you know the true length of this line, enter it. Every measurement in this session is corrected to match. Longer references work better.</p>
      <div class="wm-presets">
        <button data-length="0.0856">Bank card, long side</button>
        <button data-length="0.2794">Letter paper, long side</button>
        <button data-length="0.297">A4 paper, long side</button>
      </div>
      <form class="wm-calibrate">
        <input type="number" inputmode="decimal" step="any" min="0" required aria-label="True length">
        <span>${metric ? 'cm' : 'in'}</span><button class="wm-primary">Apply</button>
      </form><p class="wm-error" role="alert" hidden></p>`)
    const input = sheet.querySelector('input')
    const factor = metric ? 0.01 : INCH
    sheet.querySelectorAll('[data-length]').forEach((b) => {
      b.onclick = () => { input.value = +(b.dataset.length / factor).toFixed(3) }
    })
    sheet.querySelector('form').onsubmit = (e) => {
      e.preventDefault()
      if (store.calibrate(segment, input.value * factor)) {
        closeSheet()
        toast('Calibrated for this session')
      } else {
        const error = sheet.querySelector('.wm-error')
        error.textContent = 'That is too far from the measured length. Check the number, or measure the object again.'
        error.hidden = false
      }
    }
  }

  async function showTab(name) {
    const level = name === 'level'
    button('tab-level').setAttribute('aria-pressed', level)
    button('tab-measure').setAttribute('aria-pressed', !level)
    $('.wm-level').hidden = !level
    $('.wm-hud').hidden = level
    stopLevel?.()
    stopLevel = null
    if (!level) return
    if (!(await requestMotionPermission())) { $('.wm-level-value').textContent = 'Motion access is off'; return }
    if (button('tab-level').getAttribute('aria-pressed') === 'true') {
      stopLevel?.()
      stopLevel = startLevel($('.wm-level'))
    }
  }

  // ---------- lifecycle ----------
  function showStart(error) {
    running = false
    root.classList.remove('wm-running', 'wm-xr', 'wm-clean')
    $('.wm-hud').hidden = $('.wm-tabs').hidden = $('.wm-level').hidden = true
    stopLevel?.()
    stopLevel = null
    closeSheet()
    $('.wm-start').hidden = false
    button('start').disabled = false
    button('start').textContent = error ? 'Try again' : 'Start measuring'
    $('.wm-error').textContent = error?.message || ''
    $('.wm-error').hidden = !error
  }

  function fail(error) {
    if (destroyed) return
    console.error('[measure]', error)
    if (running) backend?.stop()
    showStart(error)
  }

  async function prepare() {
    if (!window.isSecureContext) throw new Error('Camera access needs HTTPS. Open this page through an https:// address.')
    backend ??= await chooseBackend(config)
    if (backend.name === 'demo' && config.backend === 'auto') {
      $('.wm-start-text').textContent = 'No AR camera on this device. Open this page on your phone, or try the simulated room: drag to look, scroll to move.'
    }
    await backend.prepare()
  }

  async function start() {
    button('start').disabled = true
    button('start').textContent = 'Starting…'
    try {
      // Already resolved after a successful preload, so iOS still sees this as the user's tap.
      await prepare()
      store.resetWorld(!backend.needsScale)
      current = null
      reference = null
      look = null
      askedScale = false
      forgetPlace()
      samples = []
      status = 'initializing'
      running = true
      const started = await backend.start({
        root, feedCanvas, renderer, scene, onFrame,
        onReset() {
          if (!store.isEmpty) toast('Tracking restarted. Measurements are saved in History', 4000)
          store.resetWorld(!backend.needsScale)
          reference = null
          look = null
          askedScale = false
          forgetPlace()
          current = null
          samples = []
        },
        onEnd: () => showStart(),
        onError: fail,
      })
      if (started === false) return showStart()
      if (!running) return
      $('.wm-start').hidden = true
      $('.wm-tabs').hidden = false
      root.classList.add('wm-running')
      root.classList.toggle('wm-xr', backend.name === 'webxr')
      showTab('measure')
      resize()
    } catch (error) { fail(error) }
  }

  const actions = {
    start,
    add: addPoint,
    undo: () => {
      if (look) look = null
      else if (placed && !store.pending && store.segments.length <= placed.after) placed = null
      else { store.undo(); return }
      refresh()
    },
    clear: () => { look = placed = null; allowed.clear(); store.clear() },
    smooth: () => {
      smooth = !smooth
      look = null
      current = null
      button('smooth').setAttribute('aria-pressed', smooth)
      refresh()
    },
    'compare-next': () => stepComparison(1),
    'compare-previous': () => stepComparison(-1),
    'compare-list': () => (button('compare-list').closest('.wm-waiting') ? warnFirst(chosen) : openObjects()),
    'compare-all': openObjects,
    'compare-off': () => { chosen = 'off'; closeSheet(); refreshComparison() },
    capture: takePicture,
    history: openHistory,
    'close-sheet': closeSheet,
    'set-scale': openScale,
    'clear-history': () => { store.clearHistory(); openHistory() },
    'units-imperial': () => { store.setUnits('imperial'); openHistory() },
    'units-metric': () => { store.setUnits('metric'); openHistory() },
    'tab-measure': () => showTab('measure'),
    'tab-level': () => showTab('level'),
  }
  root.addEventListener('click', (e) => {
    const target = e.target.closest('[data-do]')
    if (target) actions[target.dataset.do]?.()
    else if (running && $('.wm-level').hidden && !e.target.closest('.wm-sheet')) {
      const box = root.getBoundingClientRect()
      const x = e.clientX - box.left, y = e.clientY - box.top
      const id = view3d.segmentAt(x, y)
      if (id) openSegment(id)
      else if (Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) < 12) tapGround(x, y)
    }
  })
  let pressed = { x: 0, y: 0 } // tells a tap from a drag
  root.addEventListener('pointerdown', (e) => { pressed = { x: e.clientX, y: e.clientY } })
  // Keep the object search above the phone's keyboard.
  const screen = window.visualViewport
  const fitKeyboard = () => root.style.setProperty('--keyboard', `${Math.max(0, Math.round(innerHeight - screen.height - screen.offsetTop))}px`)
  screen?.addEventListener('resize', fitKeyboard)

  refresh()
  prepare().then(() => { if (!destroyed && !running) showStart() }, fail)

  return {
    root,
    store,
    get backend() { return backend?.name },
    destroy() {
      destroyed = true
      running = false
      backend?.stop()
      stopLevel?.()
      observer.disconnect()
      screen?.removeEventListener('resize', fitKeyboard)
      URL.revokeObjectURL(imageUrl)
      view3d.dispose()
      renderer.dispose()
      root.remove()
    },
  }
}
