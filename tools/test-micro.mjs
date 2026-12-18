// Local micro-interactions: chevron state rotation, row entrance fades and
// their reduced-motion fallbacks.
import assert from 'node:assert/strict'
import { launch, delay } from './cdp.mjs'
import { pageUrl } from './paths.mjs'

const c = await launch()
try {
  await c.navigate(pageUrl('preview/index.html') + '?mode=balanced&skin=1&theme=light')
  await delay(380)
  await c.evaluate(`(function () {
    var host = document.createElement('div')
    host.id = 'microHost'
    host.style.cssText = 'position:fixed;left:24px;top:220px;z-index:99999;background:#fff;padding:12px;'
    host.innerHTML =
      '<button id="microChev" type="button" aria-expanded="false">' +
        '<svg width="16" height="16" data-icon="dsw-icon-chevron-down-outline-regular" viewBox="0 0 16 16"><path d="M4 6l4 4 4-4z"/></svg>' +
      '</button>' +
      '<nav aria-label="轮次导航"><button id="microRail" data-index="0" type="button" style="transform: translate3d(0px, 40px, 0px);">mark</button></nav>' +
      '<div id="microAnswer" data-chat-flow-kind="assistant-step" data-chat-group-part="response">answer</div>' +
      '<div id="microProcess" data-chat-flow-kind="assistant-step" data-chat-group-part="process">process</div>'
    document.body.appendChild(host)
  })()`)

  await c.evaluate(`document.getElementById('microChev').setAttribute('aria-expanded', 'true')`)
  await delay(520)
  const rotated = await c.evaluate(`getComputedStyle(document.querySelector('#microChev svg')).transform`)
  assert(rotated !== 'none' && rotated !== 'matrix(1, 0, 0, 1, 0, 0)', 'expanded chevron did not rotate: ' + rotated)

  await c.evaluate(`document.getElementById('microChev').setAttribute('aria-expanded', 'false')`)
  await delay(520)
  const restored = await c.evaluate(`getComputedStyle(document.querySelector('#microChev svg')).transform`)
  assert(restored === 'none' || restored === 'matrix(1, 0, 0, 1, 0, 0)', 'collapsed chevron did not return: ' + restored)

  await c.evaluate(`(function () {
    document.getElementById('microAnswer').classList.add('dshm-row-enter')
    document.getElementById('microProcess').classList.add('dshm-row-enter')
  })()`)
  await delay(40)
  // DSH's turn-rail virtualizer positions marks with inline transforms; local
  // motion must never add a transform transition that fights that placement.
  const rail = await c.evaluate(`(function () {
    var b = document.getElementById('microRail')
    var cs = getComputedStyle(b)
    return { transform: cs.transform, transition: cs.transition }
  })()`)
  assert.equal(rail.transform, 'matrix(1, 0, 0, 1, 0, 40)', 'turn rail inline transform was disturbed: ' + rail.transform)
  assert(!/transform/.test(rail.transition), 'turn rail got a transform transition: ' + rail.transition)
  const names = await c.evaluate(`({
    answer: getComputedStyle(document.getElementById('microAnswer')).animationName,
    process: getComputedStyle(document.getElementById('microProcess')).animationName,
  })`)
  assert.equal(names.answer, 'dshm-row-fade')
  assert.equal(names.process, 'dshm-row-in')

  await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  await delay(120)
  const reduced = await c.evaluate(`({
    chevron: getComputedStyle(document.querySelector('#microChev svg')).transform,
    answer: getComputedStyle(document.getElementById('microAnswer')).animationName,
    process: getComputedStyle(document.getElementById('microProcess')).animationName,
  })`)
  assert.equal(reduced.chevron, 'none', 'reduced motion left chevron transform: ' + reduced.chevron)
  assert.equal(reduced.answer, 'none')
  assert.equal(reduced.process, 'none')

  console.log('MICRO', JSON.stringify({
    rotated: true,
    restored,
    rail,
    rowAnimations: names,
    reduced,
  }))
  console.log('MICRO OK')
} finally {
  await c.close()
}
