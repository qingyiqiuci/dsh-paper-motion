// Desktop forward-launch flight checks.
//
// Reference: Claude send recording (materialise full-size around the draft;
// spring physics; forward stretch + apex squash). Desktop adaptation: because
// DSH is wide, the new user bubble is far to the right of the composer. A stiff
// horizontal spring alone reads as a sideways launch, and a separate materialise
// hold reads as a stutter. So the runtime now launches on the first frame with
// an initial forward impulse (mostly up into the conversation, a little toward
// the target), a forward scale swell, critically damped X and springy Y.
import { launch, delay } from './cdp.mjs'
import { pageUrl } from './paths.mjs'

const c = await launch()
const BASE = pageUrl('preview/index.html') + '?mode='

async function traceMode(mode) {
  await c.navigate(BASE + mode + '&skin=1&theme=light')
  await delay(380)
  await c.evaluate(`(() => {
    window.__flightTrace = null
    const samples = []
    const start = performance.now()
    let sawClone = false
    let t0 = 0
    function tick() {
      const now = performance.now()
      const clone = document.querySelector('[data-dshm-flight]')
      const fl = window.__DSH_MOTION__ && window.__DSH_MOTION__._internal.getFlight
        ? window.__DSH_MOTION__._internal.getFlight()
        : null
      if (clone && !sawClone) { sawClone = true; t0 = now }
      if (sawClone) {
        const r = clone ? clone.getBoundingClientRect() : null
        samples.push({
          ms: now - t0,
          cr: r ? { x: r.x, y: r.y, w: r.width, h: r.height, cx: r.x + r.width / 2, cy: r.y + r.height / 2 } : null,
          cssOpacity: clone ? Number(getComputedStyle(clone).opacity) : null,
          fl,
        })
      }
      if (now - start < 1900) requestAnimationFrame(tick)
      else window.__flightTrace = samples
    }
    requestAnimationFrame(tick)
  })()`)
  await c.evaluate("document.getElementById('pv-replay').click()")
  await delay(2200)
  const trace = await c.evaluate('window.__flightTrace || []')
  const finalBubble = await c.evaluate(`(() => {
    const all = [...document.querySelectorAll('[data-message-bubble]')]
    const last = all[all.length - 1]
    const r = last.getBoundingClientRect()
    return { w: r.width, h: r.height, opacity: getComputedStyle(last).opacity }
  })()`)
  const state = await c.evaluate(`({ active: window.__DSH_MOTION__.getState().active, clones: document.querySelectorAll('[data-dshm-flight]').length })`)
  return { trace, finalBubble, state }
}

function summarize(name, run) {
  const { trace, finalBubble, state } = run
  const active = trace.filter((s) => s.fl && s.cr)
  if (active.length < 8) throw new Error(name + ': too few active frames: ' + active.length)
  const first = active[0]
  const last = active[active.length - 1]
  const duration = last.ms
  const firstMove = active.find((s) => Math.hypot(s.cr.cx - first.cr.cx, s.cr.cy - first.cr.cy) >= 3)
  const riseFirstMove = firstMove ? first.cr.cy - firstMove.cr.cy : 0
  const sideFirstMove = firstMove ? firstMove.cr.cx - first.cr.cx : 0
  const maxOver = Math.max(...active.map((s) => s.fl.targetY - s.cr.cy))
  const peak = active.reduce((a, b) => (b.cr.cy < a.cr.cy ? b : a), active[0])
  const maxStretch = Math.max(...active.map((s) => s.fl.stretch))
  const maxSquash = Math.max(...active.map((s) => s.fl.squash))
  const maxPop = Math.max(...active.map((s) => s.fl.pop))
  const maxSwell = Math.max(...active.map((s) => s.fl.swell))
  const maxScaleY = Math.max(...active.map((s) => s.fl.scaleY))
  const maxOverNorm = Math.max(...active.map((s) => s.fl.over))
  const halfX = first.cr.cx + (last.cr.cx - first.cr.cx) * 0.5
  const half = active.find((s) => s.cr.cx >= halfX)
  const riseAtHalfX = half ? half.fl.targetY - half.cr.cy : null
  // Before the apex the bubble travels up; before x converges it must not
  // reverse. Tiny squash centre jitter under 0.5px is ignored.
  let earlyYReversal = 0
  let prev = null
  for (const s of active) {
    if (s.ms > peak.ms) break
    if (prev && s.cr.cy > prev.cr.cy + 0.5) earlyYReversal++
    prev = s
  }
  let earlyXReversal = 0
  prev = null
  for (const s of active) {
    if (prev && s.fl.errorX < -2 && prev.fl.errorX < -2 && s.cr.cx < prev.cr.cx - 0.35) earlyXReversal++
    prev = s
  }
  const overSamples = active.filter((s) => s.fl.over >= 0.85)
  let squashWidest = 0
  let squashShortest = Infinity
  for (const s of overSamples) {
    squashWidest = Math.max(squashWidest, s.cr.w)
    squashShortest = Math.min(squashShortest, s.cr.h)
  }
  const handoff = Math.hypot(last.cr.cx - last.fl.targetX, last.cr.cy - last.fl.targetY)
  return {
    name,
    duration: Math.round(duration),
    firstOpacity: +first.fl.opacity.toFixed(3),
    firstW: +first.cr.w.toFixed(2),
    firstH: +first.cr.h.toFixed(2),
    finalW: +finalBubble.w.toFixed(2),
    finalH: +finalBubble.h.toFixed(2),
    initialVy: first.fl.vy,
    initialVx: first.fl.vx,
    launchMoveMs: firstMove ? Math.round(firstMove.ms) : null,
    riseFirstMove: +riseFirstMove.toFixed(1),
    sideFirstMove: +sideFirstMove.toFixed(1),
    halfX: +halfX.toFixed(1),
    riseAtHalfX: riseAtHalfX == null ? null : +riseAtHalfX.toFixed(1),
    maxOver: +maxOver.toFixed(2),
    overInBubbleHeights: +(maxOver / finalBubble.h).toFixed(2),
    maxOverNorm: +maxOverNorm.toFixed(2),
    maxStretch: +maxStretch.toFixed(4),
    maxSquash: +maxSquash.toFixed(4),
    maxPop: +maxPop.toFixed(3),
    maxSwell: +maxSwell.toFixed(4),
    maxScaleY: +maxScaleY.toFixed(3),
    apexMs: Math.round(peak.ms),
    earlyYReversal,
    earlyXReversal,
    squashWidths: squashWidest ? +(squashWidest / finalBubble.w).toFixed(4) : null,
    squashHeights: squashShortest < Infinity ? +(squashShortest / finalBubble.h).toFixed(4) : null,
    handoff: +handoff.toFixed(2),
    endActive: state.active,
    endClones: state.clones,
    finalOpacity: finalBubble.opacity,
  }
}

try {
  // Send-button morph: arrow -> stop icon becomes a thin bar widening to square.
  await c.navigate(BASE + 'balanced&skin=1&theme=light')
  await delay(420)
  const morph = await c.evaluate(`(async () => {
    const btn = document.getElementById('pv-send')
    const before = { marked: btn.hasAttribute('data-dshm-send'), state: btn.getAttribute('data-dshm-send-state') }
    btn.setAttribute('data-sending', '')
    btn.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16"><rect x="3.5" y="3.5" width="9" height="9" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>'
    await new Promise((r) => setTimeout(r, 60))
    const svg = btn.querySelector('svg')
    const during = { state: btn.getAttribute('data-dshm-send-state'), morph: btn.classList.contains('dshm-send-morph'), anim: getComputedStyle(svg).animationName }
    await new Promise((r) => setTimeout(r, 420))
    const after = { state: btn.getAttribute('data-dshm-send-state'), morph: btn.classList.contains('dshm-send-morph'), anim: getComputedStyle(btn.querySelector('svg')).animationName }
    return { before, during, after }
  })()`)
  console.log('SEND-MORPH', JSON.stringify(morph))
  if (!morph.before.marked || morph.before.state !== 'send') throw new Error('send button was not recognised as send')
  if (!morph.during.morph || morph.during.state !== 'stop') throw new Error('arrow -> stop did not engage the morph pass')
  if (morph.during.anim !== 'dshm-stop-morph') throw new Error('stop glyph is not animated: ' + morph.during.anim)
  if (morph.after.morph || morph.after.anim !== 'none') throw new Error('morph class/animation stuck after transition')

  const balanced = summarize('balanced', await traceMode('balanced'))
  console.log('FLIGHT-BALANCED', JSON.stringify(balanced))
  if (!(balanced.firstW / balanced.finalW >= 0.9)) throw new Error('bubble was shrunk to glyph size at launch: ' + balanced.firstW + ' vs ' + balanced.finalW)
  if (balanced.firstW / balanced.finalW > 1.08) throw new Error('bubble was over-scaled at launch: ' + balanced.firstW / balanced.finalW)
  if (!(balanced.firstOpacity >= 0.25 && balanced.firstOpacity <= 0.6)) throw new Error('bubble was not faintly visible in the send frame: ' + balanced.firstOpacity)
  if (!(balanced.launchMoveMs != null && balanced.launchMoveMs <= 25)) throw new Error('bubble stalled before starting to move: ' + balanced.launchMoveMs + 'ms')
  if (!(balanced.initialVy < -800 && Math.abs(balanced.initialVy) > Math.abs(balanced.initialVx) * 2)) throw new Error('launch did not start with a forward/up velocity: vx=' + balanced.initialVx + ' vy=' + balanced.initialVy)
  if (!(balanced.riseFirstMove >= balanced.sideFirstMove * 0.8)) throw new Error('first motion reads sideways instead of forward: rise=' + balanced.riseFirstMove + ' side=' + balanced.sideFirstMove)
  if (!(balanced.maxPop >= 0.8 && balanced.maxSwell >= 0.05 && balanced.maxScaleY >= 1.07)) throw new Error('no forward scale swell: pop=' + balanced.maxPop + ' swell=' + balanced.maxSwell + ' maxScaleY=' + balanced.maxScaleY)
  if (!(balanced.maxOver >= balanced.finalH * 0.6)) throw new Error('forward arc is too flat: ' + balanced.maxOver + 'px above target')
  if (!(balanced.riseAtHalfX != null && balanced.riseAtHalfX >= 5)) throw new Error('bubble was still below the destination at half horizontal travel (sideways look): ' + balanced.riseAtHalfX)
  if (balanced.earlyYReversal || balanced.earlyXReversal) throw new Error('pre-apex motion reversed: y=' + balanced.earlyYReversal + ' x=' + balanced.earlyXReversal)
  if (!(balanced.maxStretch > 0.03)) throw new Error('no forward stretch: ' + balanced.maxStretch)
  if (!(balanced.maxSquash > 0.07 && balanced.maxOverNorm >= 0.9)) throw new Error('no apex squash: term=' + balanced.maxSquash + ' over=' + balanced.maxOverNorm)
  if (!(balanced.squashWidths > 1.01 && balanced.squashHeights < 0.96)) throw new Error('apex squash is not wider-and-shorter: w=' + balanced.squashWidths + ' h=' + balanced.squashHeights)
  if (!(balanced.handoff <= 2.2)) throw new Error('last painted clone missed the live destination: ' + balanced.handoff)
  if (balanced.endActive || balanced.endClones !== 0 || balanced.finalOpacity !== '1') throw new Error('flight did not hand off cleanly')
  if (!(balanced.duration >= 430 && balanced.duration <= 800)) throw new Error('balanced flight duration out of range: ' + balanced.duration)

  const calm = summarize('calm', await traceMode('calm'))
  console.log('FLIGHT-CALM', JSON.stringify(calm))
  if (!(calm.maxOver > 0.5)) throw new Error('calm launch has no forward rise at all: ' + calm.maxOver)
  if (!(calm.maxOver < balanced.maxOver * 0.5)) throw new Error('calm forward arc is not more restrained: ' + calm.maxOver + ' vs ' + balanced.maxOver)
  if (calm.maxSquash > 0.001) throw new Error('calm must not squash: ' + calm.maxSquash)
  if (!(calm.initialVy < -500 && calm.launchMoveMs <= 25)) throw new Error('calm did not launch forward immediately')
  if (!(calm.duration < balanced.duration)) throw new Error('calm is not shorter than balanced: ' + calm.duration + ' vs ' + balanced.duration)
  if (calm.earlyYReversal || calm.earlyXReversal) throw new Error('calm reversed before its apex/target')

  const lively = summarize('lively', await traceMode('lively'))
  console.log('FLIGHT-LIVELY', JSON.stringify(lively))
  if (!(lively.maxOver > balanced.maxOver * 1.25)) throw new Error('lively forward arc is not clearly stronger: ' + lively.maxOver + ' vs ' + balanced.maxOver)
  if (!(lively.maxSquash > balanced.maxSquash * 1.12)) throw new Error('lively squash is not stronger: ' + lively.maxSquash + ' vs ' + balanced.maxSquash)
  if (!(lively.maxSwell > balanced.maxSwell * 1.15)) throw new Error('lively forward swell is not stronger: ' + lively.maxSwell + ' vs ' + balanced.maxSwell)
  if (lively.earlyYReversal || lively.earlyXReversal) throw new Error('lively reversed before its apex/target')
  if (lively.endActive || lively.endClones !== 0 || lively.finalOpacity !== '1') throw new Error('lively handoff left residue')
  if (!(lively.duration < 1000)) throw new Error('lively flight overstayed: ' + lively.duration)

  console.log('FLIGHT OK')
} finally {
  await c.close()
}
