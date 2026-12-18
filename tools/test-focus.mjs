import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { launch, delay } from './cdp.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const harness = pathToFileURL(path.join(__dirname, 'focus-harness.html')).href
const shots = path.join(__dirname, '..', 'shots')

const c = await launch({ width: 1440, height: 940 })
async function open(query) {
  await c.navigate(harness + '?' + query)
  await delay(80)
  const ready = await c.evaluate(`!!(window.__DSH_MOTION__ && window.__snapshot && window.__completeTurn)`)
  assert.equal(ready, true, 'focus harness did not boot')
}
async function snap() { return await c.evaluate('window.__snapshot()') }
async function waitSettled({ allowNoFocus = false, timeout = 4200 } = {}) {
  const start = Date.now()
  let s = null
  while (Date.now() - start < timeout) {
    s = await snap()
    const f = s.focus
    if (f.doneForRun && f.lastResult && !f.focusing && (!s.glide || !s.glide.glide)) return s
    if (allowNoFocus && Date.now() - start > 950) return s
    await delay(70)
  }
  return s
}

try {
  // 1. Two candidate reading lines: answer top at 1/3 (lower 2/3 for the
  //    answer) and at 1/2 (half process / half answer).
  const measured = {}
  for (const mode of ['two-thirds', 'half']) {
    await open('scenario=runAtStart&mode=' + mode)
    await c.evaluate('window.__completeTurn({ strayAfter: 430 })')
    const s = await waitSettled()
    const ratio = mode === 'two-thirds' ? 1 / 3 : 0.5
    assert.equal(s.focus.mode, mode)
    assert(s.focus.lastResult && s.focus.lastResult.applied, mode + ' focus did not apply', s.focus)
    assert.equal(s.focus.lastResult.instant, false)
    const expectedTop = s.readingH * ratio
    assert(Math.abs(s.answerTopRel - expectedTop) <= 2.5, mode + ' answer top is off its reading line', { got: s.answerTopRel, expectedTop, s })
    const expectedVisible = s.readingH * (1 - ratio)
    assert(Math.abs(s.visibleAnswerPx - expectedVisible) <= 3, mode + ' visible answer share is off', { got: s.visibleAnswerPx, expectedVisible, s })
    assert(Math.abs(s.scrollTop - s.focus.lastResult.targetTop) <= 1.5, mode + ' glide drifted after a stray tail-follow write', { top: s.scrollTop, target: s.focus.lastResult.targetTop, glide: s.glide })
    assert(Math.abs(s.scrollTop - s.maxTop) > 100, mode + ' ended at the bottom instead of the answer top')
    // Answer really begins with its title and the visible answer area is a
    // contiguous beginning of that answer, not its tail.
    const titleVisible = await c.evaluate(`(() => {
      var a = document.querySelector('#finalAnswer h2')
      if (!a) return false
      var r = a.getBoundingClientRect(), seat = document.querySelector('[data-composer-seat]').getBoundingClientRect()
      return r.top >= 0 && r.bottom <= seat.top
    })()`)
    assert.equal(titleVisible, true, mode + ' did not leave the answer heading visible')
    measured[mode] = s
    fs.mkdirSync(shots, { recursive: true })
    await c.screenshot(path.join(shots, mode === 'two-thirds' ? 'focus-two-thirds.png' : 'focus-half.png'))
    console.log('FOCUS-' + mode.toUpperCase(), JSON.stringify({
      readingH: s.readingH,
      answerTopRel: s.answerTopRel,
      visibleAnswerPx: s.visibleAnswerPx,
      visibleAnswerShare: Math.round((s.visibleAnswerPx / s.readingH) * 100) + '%',
      visibleProcessPx: s.visibleProcessPx,
      target: s.focus.lastResult.targetTop,
      final: s.scrollTop,
      omega: s.focus.lastResult.instant === false ? 9.4 : 0,
    }))
  }

  // 2. Extremely fast turn: running state never observed. Fallback after DOM
  //    quiet must still land the answer on the reading line.
  {
    await open('scenario=fast&mode=two-thirds')
    await c.evaluate(`window.__beginSend(); window.__completeTurn()`)
    const s = await waitSettled()
    assert(s.focus.lastResult && s.focus.lastResult.applied, 'fast turn fallback did not focus', s.focus)
    assert(Math.abs(s.answerTopRel - s.readingH / 3) <= 2.5, 'fast turn answer top off line', s)
    console.log('FOCUS-FAST-TURN', JSON.stringify({ answerTopRel: s.answerTopRel, visibleAnswerPx: s.visibleAnswerPx, attempts: s.focus.attempts }))
  }

  // 3. Normal captured send → running → completed (real observer path).
  {
    await open('scenario=send&mode=two-thirds')
    await c.evaluate('window.__beginSend()')
    await delay(120)
    const mid = await snap()
    assert.equal(mid.focus.running, true, 'captured send did not enter running state')
    await c.evaluate('window.__completeTurn()')
    const s = await waitSettled()
    assert(s.focus.lastResult && s.focus.lastResult.applied, 'captured send turn did not focus after completion', s.focus)
    assert(Math.abs(s.answerTopRel - s.readingH / 3) <= 2.5, 'captured send answer top off line', s)
    console.log('FOCUS-SEND-TURN', JSON.stringify({ answerTopRel: s.answerTopRel, target: s.focus.lastResult.targetTop, final: s.scrollTop }))
  }

  // 4. DSH's input-fold choreography still owns the layout: focusing must
  //    wait for it to release, then land on the final post-fold geometry.
  {
    await open('scenario=runAtStart&mode=two-thirds')
    await c.evaluate('window.__completeTurn({ foldDelay: 360 })')
    await delay(260)
    const during = await snap()
    assert(during.answerTopRel != null, 'answer missing during fold wait')
    const s = await waitSettled()
    assert(s.focus.lastResult && s.focus.lastResult.applied, 'fold-delayed turn never focused', s.focus)
    assert(Math.abs(s.answerTopRel - s.readingH / 3) <= 2.5, 'fold-delayed answer top off line', s)
    console.log('FOCUS-WAIT-FOR-FOLD', JSON.stringify({ duringTop: during.answerTopRel, finalTop: s.answerTopRel, expected: Math.round(s.readingH / 3 * 10) / 10 }))
  }

  // 5. User wheel input during generation wins: no automatic reposition.
  {
    await open('scenario=runAtStart&mode=two-thirds')
    await c.evaluate(`(function () {
      var s = document.getElementById('scroller')
      var d = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
      var y = Math.max(0, d.get.call(s) - 120)
      document.getElementById('flow').dispatchEvent(new WheelEvent('wheel', { deltaY: -120, bubbles: true, cancelable: true }))
      d.set.call(s, y)
      s.dispatchEvent(new Event('scroll'))
    })()`)
    const userPos = await snap()
    await c.evaluate('window.__completeTurn()')
    const s = await waitSettled({ allowNoFocus: true })
    assert.equal(s.focus.userDetached, true, 'wheel did not mark user takeover', s.focus)
    assert.equal(s.focus.lastResult, null, 'wheel takeover still ran focus', s.focus)
    assert(Math.abs(s.scrollTop - userPos.scrollTop) <= 2, 'wheel takeover changed the user scroll position', { userPos: userPos.scrollTop, final: s.scrollTop })
    console.log('FOCUS-USER-WHEEL', JSON.stringify({ userDetached: s.focus.userDetached, finalTop: s.scrollTop, userPos: userPos.scrollTop, maxTop: s.maxTop }))
  }

  // 6. Pressing Stop cancels the pending focus as a user takeover.
  {
    await open('scenario=runAtStart&mode=two-thirds')
    await c.evaluate(`(() => {
      var btn = document.getElementById('runBtn')
      btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerId: 3, pointerType: 'mouse' }))
      btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, button: 0, pointerId: 3, pointerType: 'mouse' }))
    })()`)
    await c.evaluate('window.__completeTurn()')
    const s = await waitSettled({ allowNoFocus: true })
    assert.equal(s.focus.userDetached, true, 'Stop click did not mark takeover', s.focus)
    assert.equal(s.focus.lastResult, null, 'Stop click still focused answer', s.focus)
    console.log('FOCUS-USER-STOP', JSON.stringify({ userDetached: s.focus.userDetached, finalTop: s.scrollTop }))
  }

  // 7. Plugin disabled: never reposition.
  {
    await open('scenario=off&mode=two-thirds')
    await c.evaluate('window.__completeTurn()')
    const s = await waitSettled({ allowNoFocus: true })
    assert.equal(s.focus.lastResult, null, 'disabled plugin still focused answer', s.focus)
    assert(Math.abs(s.scrollTop - s.maxTop) <= 2, 'disabled plugin moved scroll', s)
    console.log('FOCUS-OFF', JSON.stringify({ enabled: s.state.prefs.enabled, finalTop: s.scrollTop }))
  }

  // 8. prefers-reduced-motion: jump straight to the reading line, no animated
  //    scroll. The feature still positions the answer accessibly.
  {
    await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    await open('scenario=runAtStart&mode=two-thirds')
    await c.evaluate('window.__completeTurn()')
    const s = await waitSettled()
    assert(s.focus.lastResult && s.focus.lastResult.applied, 'reduced-motion did not position answer', s.focus)
    assert.equal(s.focus.lastResult.instant, true, 'reduced-motion did not use instant jump', s.focus.lastResult)
    assert(Math.abs(s.answerTopRel - s.readingH / 3) <= 2.5, 'reduced-motion answer top off line', s)
    assert(!s.glide || !s.glide.glide, 'reduced-motion left an animated scroll running', s.glide)
    await c.send('Emulation.setEmulatedMedia', { features: [] })
    console.log('FOCUS-REDUCED', JSON.stringify({ instant: s.focus.lastResult.instant, answerTopRel: s.answerTopRel }))
  }

  // 9. Real DSH stop-button markup: a rounded rect + aria-label="停止生成"
  //    without data-sending must be recognized as running (and as Stop, not a
  //    send intent). Ensure markSendButtons marks it accordingly.
  {
    await open('scenario=runAtStart&mode=two-thirds')
    const glyph = await c.evaluate(`(() => {
      var b = document.getElementById('runBtn')
      var rect = !!b.querySelector('svg[viewBox="0 0 16 16"] rect')
      return { rect, label: b.getAttribute('aria-label'), sendState: b.getAttribute('data-dshm-send-state'), marked: b.hasAttribute('data-dshm-send'), running: window.__DSH_MOTION__._internal.getTurnFocus().running }
    })()`)
    assert.equal(glyph.rect, true)
    assert.equal(glyph.label, '停止生成')
    assert.equal(glyph.sendState, 'stop', 'real stop glyph was not classified as stop')
    assert.equal(glyph.running, true, 'real stop glyph did not arm running state')
    await c.evaluate('window.__completeTurn()')
    const done = await waitSettled()
    const arrowState = await c.evaluate(`document.getElementById('runBtn').getAttribute('data-dshm-send-state')`)
    assert.equal(arrowState, 'send', 'button did not return to send state after completion')
    assert(done.focus.lastResult && done.focus.lastResult.applied)
    console.log('FOCUS-REAL-STOP-GLYPH', JSON.stringify({ duringState: glyph.sendState, running: glyph.running, afterState: arrowState }))
  }

  // Keep measured data for the visual comparison summary.
  fs.writeFileSync(path.join(shots, 'focus-compare.json'), JSON.stringify({
    capturedAt: new Date().toISOString(),
    viewport: { width: 1440, height: 940 },
    modes: Object.fromEntries(Object.entries(measured).map(([k, s]) => [k, {
      readingH: s.readingH,
      answerTopRel: s.answerTopRel,
      visibleAnswerPx: s.visibleAnswerPx,
      answerShare: Math.round((s.visibleAnswerPx / s.readingH) * 1000) / 1000,
      processAboveTopRel: s.processTopRel,
      processBottomRel: s.processBottomRel,
    }])),
  }, null, 2))
  console.log('FOCUS OK')
} finally {
  await c.close()
}
