// Frame-level quality checks for Paper Motion:
//   A. the flying clone re-aims at a destination that moves mid-flight;
//   B. DSH-style instantaneous tail-follow jumps ease into a glide instead of
//      snapping, while the clone still lands on the moving bubble;
//   C. a user wheel gesture aborts the glide and returns control immediately.
import { launch, delay } from './cdp.mjs'
import { pageUrl } from './paths.mjs'

const c = await launch()
const URL_PREVIEW = pageUrl('preview/index.html') + '?mode=balanced&skin=1&theme=light'
const URL_HARNESS = pageUrl('tools/scroll-harness.html')

async function testRetarget() {
  await c.navigate(URL_PREVIEW)
  await delay(350)
  await c.evaluate(`(() => {
    window.__probe = { started: false, done: false, frames: 0, lastErr: 0, lastClone: null, shiftAt: 0, gapAfter: null, opacityAtHandoff: null, filterAtHandoff: null }
    const state = window.__probe
    let shifted = false
    let t0 = performance.now()
    function tick() {
      const clone = document.querySelector('[data-dshm-flight]')
      const bubbles = [...document.querySelectorAll('.pv-user [data-message-bubble]')]
      const bubble = bubbles[bubbles.length - 1]
      if (clone && bubble) {
        state.started = true
        state.frames += 1
        if (!shifted && state.frames >= 3) {
          shifted = true
          const row = bubble.closest('.pv-user')
          row.style.marginTop = '-48px'
          row.style.marginRight = '36px'
          state.shiftAt = Math.round(performance.now() - t0)
        }
        const br = bubble.getBoundingClientRect()
        const cr = clone.getBoundingClientRect()
        state.lastErr = Math.hypot((br.left + br.width / 2) - (cr.left + cr.width / 2), (br.top + br.height / 2) - (cr.top + cr.height / 2))
        state.lastClone = { x: cr.left + cr.width / 2, y: cr.top + cr.height / 2 }
      } else if (state.started && !clone && !state.done && bubble) {
        const br = bubble.getBoundingClientRect()
        const cs = getComputedStyle(bubble)
        state.done = true
        state.gapAfter = state.lastClone ? Math.hypot((br.left + br.width / 2) - state.lastClone.x, (br.top + br.height / 2) - state.lastClone.y) : null
        state.opacityAtHandoff = cs.opacity
        state.filterAtHandoff = cs.filter
        return
      }
      if (performance.now() - t0 < 1600) requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })()`)
  await c.evaluate("document.getElementById('pv-replay').click()")
  await delay(1400)
  const probe = await c.evaluate('window.__probe')
  return probe
}

async function runHarnessScript(body, waitMs) {
  await c.navigate(URL_HARNESS)
  await delay(350)
  await c.evaluate(body)
  await delay(waitMs)
}

async function collectHarness() {
  return c.evaluate(`(() => {
    const scroller = document.getElementById('scroller')
    const samples = window.__trace || []
    return {
      samples,
      floor: Math.max(0, scroller.scrollHeight - scroller.clientHeight),
      finalTop: Math.round(scroller.scrollTop * 10) / 10,
      cloneCount: document.querySelectorAll('[data-dshm-flight]').length,
      state: window.__DSH_MOTION__.getState(),
      menuSurface: getComputedStyle(document.body).getPropertyValue('--dsw-menu-surface-fill').trim(),
      specificMenu: getComputedStyle(document.body).getPropertyValue('--dsw-specific-menu').trim(),
      menuBackdrop: getComputedStyle(document.body).getPropertyValue('--dsw-menu-backdrop-filter').trim(),
      columnMotion: document.getElementById('flow').getAttribute('data-chat-motion'),
    }
  })()`)
}

async function testClickReliability() {
  await c.navigate(URL_PREVIEW)
  await delay(350)
  const rect = await c.evaluate(`(() => {
    const button = document.createElement('button')
    button.id = 'edge-probe'
    button.textContent = 'probe'
    button.style.cssText = 'position:fixed;left:60px;top:160px;width:28px;height:28px;padding:0;font-size:10px;z-index:9999'
    window.__edgeClicks = 0
    button.addEventListener('click', () => { window.__edgeClicks += 1 })
    document.body.appendChild(button)
    const r = button.getBoundingClientRect()
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
  })()`)
  // Press dead centre of the last pixel at the bottom-right corner, well past
  // the 90ms press transition, then release at the same spot.
  const x = rect.right - 0.5
  const y = rect.bottom - 0.5
  await c.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
  await delay(260)
  const mid = await c.evaluate(`(() => {
    const el = document.getElementById('edge-probe')
    const cs = getComputedStyle(el)
    return { pressed: el.hasAttribute('data-dshm-press'), scale: cs.scale, opacity: Number(cs.opacity) }
  })()`)
  await c.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
  await delay(120)
  const clicks = await c.evaluate('window.__edgeClicks')
  await delay(420)
  const after = await c.evaluate(`(() => {
    const el = document.getElementById('edge-probe')
    const cs = getComputedStyle(el)
    return { pressed: el.hasAttribute('data-dshm-press'), releasing: el.classList.contains('dshm-releasing'), scale: cs.scale, opacity: Number(cs.opacity) }
  })()`)
  return { mid, clicks, after }
}

function analyze(trace) {
  const samples = trace.samples
  const scrollVals = samples.map(s => s[1])
  const distinct = new Set(scrollVals.map(v => v.toFixed(1))).size
  let maxStep = 0
  let movingFrames = 0
  for (let i = 1; i < samples.length; i++) {
    const d = Math.abs(samples[i][1] - samples[i - 1][1])
    if (d > 0.05) movingFrames++
    if (d > maxStep) maxStep = d
  }
  let lastActiveIdx = -1
  for (let i = 0; i < samples.length; i++) if (samples[i][7]) lastActiveIdx = i
  let lastCloneIdx = -1
  for (let i = 0; i < samples.length; i++) if (samples[i][5] !== null) lastCloneIdx = i
  let handoffErr = null
  if (lastCloneIdx >= 0) {
    const s = samples[lastCloneIdx]
    handoffErr = Math.hypot(s[3] - s[5], s[4] - s[6])
  }
  // How continuous was the flying clone itself? While it is visible and the
  // destination is moving upward, the clone should travel upward smoothly:
  // no reversal frames and no giant single-frame leap.
  let cloneReversals = 0
  let maxCloneStep = 0
  let previousCloneCy = null
  let dominantDirection = 0
  for (const sample of samples) {
    if (!sample[7] || sample[6] === null) continue
    if (previousCloneCy !== null) {
      const step = sample[6] - previousCloneCy
      if (Math.abs(step) > 0.2) {
        const direction = step < 0 ? -1 : 1
        if (dominantDirection === 0) dominantDirection = direction
        else if (direction !== dominantDirection) cloneReversals++
      }
      maxCloneStep = Math.max(maxCloneStep, Math.abs(step))
    }
    previousCloneCy = sample[6]
  }
  const after = lastActiveIdx >= 0 ? samples[Math.min(samples.length - 1, lastActiveIdx + 2)] : null
  return {
    sampleCount: samples.length,
    distinctScrollValues: distinct,
    movingFrames,
    maxSingleFrameStep: Math.round(maxStep * 10) / 10,
    cloneReversals,
    maxCloneStep: Math.round(maxCloneStep * 10) / 10,
    lastActiveIdx,
    lastCloneIdx,
    handoffErr: handoffErr === null ? null : Math.round(handoffErr * 100) / 100,
    opacityAfter: after ? after[8] : null,
  }
}

try {
  const retarget = await testRetarget()
  console.log('RETARGET', JSON.stringify(retarget))
  if (!(retarget.lastErr <= 3)) throw new Error('clone did not re-aim to a moved destination: ' + retarget.lastErr)
  if (!(retarget.gapAfter <= 3)) throw new Error('handoff jumped after clone removal: ' + retarget.gapAfter)
  if (retarget.opacityAtHandoff !== '1') throw new Error('bubble was not fully opaque at handoff: ' + retarget.opacityAtHandoff)
  if (retarget.filterAtHandoff !== 'none') throw new Error('handoff left a filter on the bubble: ' + retarget.filterAtHandoff)

  await runHarnessScript(`(() => {
    window.__prepareSend('测试滑行')
    window.__startTrace(1900)
    setTimeout(() => { window.__appendUser('测试滑行'); window.__snap() }, 30)
    setTimeout(() => { window.__appendAgent(3); window.__snap() }, 150)
    setTimeout(() => { window.__appendAgent(2); window.__snap() }, 280)
  })()`, 2200)
  const glide = await collectHarness()
  const glideStats = analyze(glide)
  console.log('GLIDE', JSON.stringify({ ...glideStats, floor: glide.floor, finalTop: glide.finalTop, cloneCount: glide.cloneCount, columnMotion: glide.columnMotion }))
  console.log('SURFACES', JSON.stringify({ menuSurface: glide.menuSurface, specificMenu: glide.specificMenu, menuBackdrop: glide.menuBackdrop }))
  if (glideStats.distinctScrollValues < 12) throw new Error('scroll still snapped; too few intermediate values')
  if (glideStats.movingFrames < 12) throw new Error('scroll did not ease over multiple frames')
  if (glideStats.maxSingleFrameStep > 20) throw new Error('scroll still jumped too far in one frame: ' + glideStats.maxSingleFrameStep)
  if (glide.columnMotion !== '') throw new Error('harness did not keep the DSH column motion scope active')
  if (glideStats.cloneReversals > 0) throw new Error('flying clone reversed direction mid-flight: ' + glideStats.cloneReversals)
  // The forward launch deliberately leaves the composer with initial momentum
  // (≈2600px/s vertical in the preview), so the first visible frame can advance
  // ~30px. Allow up to 40px while still catching later discontinuous hops.
  if (glideStats.maxCloneStep > 40) throw new Error('flying clone jumped in one frame: ' + glideStats.maxCloneStep)
  if (glideStats.handoffErr > 3) throw new Error('clone missed the gliding destination: ' + glideStats.handoffErr)
  if (Math.abs(glide.finalTop - glide.floor) > 1.5) throw new Error('glide did not settle at the tail: ' + glide.finalTop + ' vs ' + glide.floor)
  if (glide.cloneCount !== 0) throw new Error('clone left behind')
  if (glide.menuSurface !== '#ffffff' || glide.specificMenu !== '#ffffff') throw new Error('menu surfaces are not opaque Claude popover white')
  if (glide.menuBackdrop !== 'none') throw new Error('menu backdrop filter was not disabled')

  // A user wheel mid-glide must immediately hand scrolling back.
  await c.navigate(URL_HARNESS)
  await delay(350)
  await c.evaluate(`(() => {
    window.__prepareSend('打断滑行')
    window.__startTrace(1200)
    setTimeout(() => { window.__appendUser('打断滑行'); window.__snap() }, 30)
    setTimeout(() => { document.getElementById('flow').dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 36 })) }, 130)
  })()`)
  await delay(1400)
  const cancel = await collectHarness()
  const cs = cancel.samples
  const atWheel = cs.find(s => s[0] >= 130) || cs[0]
  const last = cs[cs.length - 1]
  const afterWheel = cs.filter(s => s[0] > 190)
  let maxAfter = 0
  for (let i = 1; i < afterWheel.length; i++) maxAfter = Math.max(maxAfter, Math.abs(afterWheel[i][1] - afterWheel[i - 1][1]))
  console.log('WHEEL-CANCEL', JSON.stringify({ atWheelTop: atWheel[1], finalTop: last[1], maxAfterWheel: Math.round(maxAfter * 100) / 100, cloneCount: cancel.cloneCount }))
  if (maxAfter > 0.6) throw new Error('glide kept writing after wheel: ' + maxAfter)

  // The smoother stays attached after a wheel, and keeps easing later
  // programmatic follow jumps without needing another send.
  await runHarnessScript(`(() => {
    window.__startTrace(1900)
    setTimeout(() => { window.__appendAgent(4); window.__snap() }, 60)
    setTimeout(() => { document.getElementById('flow').dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 30 })) }, 560)
    setTimeout(() => { window.__appendAgent(3); window.__snap() }, 820)
  })()`, 2200)
  const persist = await collectHarness()
  const second = persist.samples.filter(s => s[0] >= 840)
  const secondDistinct = new Set(second.map(s => s[1].toFixed(1))).size
  let secondMaxStep = 0
  for (let i = 1; i < second.length; i++) {
    secondMaxStep = Math.max(secondMaxStep, Math.abs(second[i][1] - second[i - 1][1]))
  }
  console.log('PERSISTENT-AFTER-IDLE', JSON.stringify({ secondDistinct, secondMaxStep: Math.round(secondMaxStep * 10) / 10, finalTop: persist.finalTop, floor: persist.floor }))
  if (secondDistinct < 6) throw new Error('smoother did not stay attached after wheel/idle: ' + secondDistinct)
  if (secondMaxStep > 45) throw new Error('long-running follow still snapped: ' + secondMaxStep)
  if (Math.abs(persist.finalTop - persist.floor) > 1.5) throw new Error('persistent glide did not settle: ' + persist.finalTop + ' vs ' + persist.floor)

  // Active DSH fold choreography must still get raw scroll writes: the
  // smoother yields completely to the fold batch instead of fighting it.
  await c.navigate(URL_HARNESS)
  await delay(350)
  await c.evaluate(`(() => {
    const flow = document.getElementById('flow')
    const scroller = document.getElementById('scroller')
    scroller.scrollTop = scroller.scrollHeight
    window.__foldBefore = scroller.scrollTop
    flow.setAttribute('data-input-fold', '')
    window.__startTrace(700)
    setTimeout(() => { scroller.scrollTop = 0 }, 80)
  })()`)
  await delay(900)
  const fold = await c.evaluate(`(() => {
    const scroller = document.getElementById('scroller')
    const samples = window.__trace || []
    const after = samples.filter(s => s[0] >= 60)
    const intermediate = after.filter(s => s[1] > 0.5 && s[1] < window.__foldBefore - 0.5).length
    return { before: Math.round(window.__foldBefore), finalTop: Math.round(scroller.scrollTop), intermediate, samples: after.length }
  })()`)
  console.log('FOLD-YIELD', JSON.stringify(fold))
  if (fold.before < 100) throw new Error('fold-yield fixture did not start at the tail: ' + fold.before)
  if (fold.intermediate !== 0) throw new Error('smoother fought an active DSH fold batch: ' + fold.intermediate + ' intermediate frames')
  if (fold.finalTop !== 0) throw new Error('fold write did not pass through: ' + fold.finalTop)

  // Click reliability: pressing a small button at its very edge must still
  // deliver the click. The press effect must not scale/move the hit box.
  const click = await testClickReliability()
  console.log('EDGE-CLICK', JSON.stringify(click))
  if (click.clicks !== 1) throw new Error('edge click was lost: ' + click.clicks)
  if (!click.mid.pressed) throw new Error('press state was not applied')
  if (click.mid.scale !== 'none') throw new Error('press effect scaled the hit target: ' + click.mid.scale)
  if (!(click.mid.opacity < 0.95)) throw new Error('press feedback did not dim: ' + click.mid.opacity)
  if (click.after.pressed || click.after.releasing) throw new Error('press classes stuck after release')
  if (click.after.scale !== 'none') throw new Error('button left with a transform: ' + click.after.scale)

  console.log('QUALITY OK')
} finally {
  await c.close()
}
