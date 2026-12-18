import { launch, delay } from './cdp.mjs'
import { pageUrl, shotPath } from './paths.mjs'
const c = await launch()
async function fresh(query='') {
  const extra = query || '&theme=light'
  await c.navigate(pageUrl('preview/index.html') + '?mode=balanced&skin=1' + extra)
  await delay(350)
}
async function sendViaReplay() { await c.evaluate("document.getElementById('pv-replay').click()") }
try {
  // 1. OFF — no flight, message appears immediately
  await fresh()
  await c.evaluate("window.__DSH_MOTION__.setPrefs({enabled:false})")
  await sendViaReplay(); await delay(500)
  console.log('OFF', await c.evaluate(`(() => { const b=[...document.querySelectorAll('[data-message-bubble]')].pop(); return {state:window.__DSH_MOTION__.getState(), clone:!!document.querySelector('[data-dshm-flight]'), opacity:getComputedStyle(b).opacity, bubbles:document.querySelectorAll('[data-message-bubble]').length} })()`))

  // 2. CALM
  await fresh(); await c.evaluate("window.__DSH_MOTION__.setPrefs({intensity:'calm'})")
  await sendViaReplay(); await delay(260)
  console.log('CALM mid', await c.evaluate(`({state:window.__DSH_MOTION__.getState(), clone:!!document.querySelector('[data-dshm-flight]'), ghosts:document.querySelectorAll('.dshm-flight-ghost').length})`))
  await delay(600)
  console.log('CALM end', await c.evaluate(`({active:window.__DSH_MOTION__.getState().active, clones:document.querySelectorAll('[data-dshm-flight], .dshm-flight-ghost').length, op:getComputedStyle([...document.querySelectorAll('[data-message-bubble]')].pop()).opacity})`))

  // 3. LIVELY + dark
  await fresh('&theme=dark'); await c.evaluate("window.__DSH_MOTION__.setPrefs({intensity:'lively'})")
  await sendViaReplay(); await delay(330)
  console.log('LIVELY mid', await c.evaluate(`({state:window.__DSH_MOTION__.getState(), ghosts:document.querySelectorAll('.dshm-flight-ghost').length, cloneBg: getComputedStyle(document.querySelector('[data-dshm-flight]')).backgroundColor})`))
  await c.screenshot(shotPath('flight-lively-dark.png'))
  await delay(700)
  console.log('LIVELY end', await c.evaluate(`({active:window.__DSH_MOTION__.getState().active, clones:document.querySelectorAll('[data-dshm-flight], .dshm-flight-ghost').length})`))

  // 4. Interrupt with Escape mid-flight
  await fresh(); await sendViaReplay(); await delay(300)
  const beforeCancel = await c.evaluate(`({active:window.__DSH_MOTION__.getState().active, clones:document.querySelectorAll('[data-dshm-flight]').length})`)
  await c.evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))")
  await delay(60)
  console.log('INTERRUPT', beforeCancel, await c.evaluate(`(() => { const b=[...document.querySelectorAll('[data-message-bubble]')].pop(); return {active:window.__DSH_MOTION__.getState().active, clones:document.querySelectorAll('[data-dshm-flight], .dshm-flight-ghost').length, op:getComputedStyle(b).opacity} })()`))

  // 5. Interrupt with pointerdown
  await sendViaReplay(); await delay(300)
  await c.evaluate("document.querySelector('.pv-flow').dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0,pointerId:7,pointerType:'mouse'}))")
  await delay(60)
  console.log('POINTER INTERRUPT', await c.evaluate(`({active:window.__DSH_MOTION__.getState().active, clones:document.querySelectorAll('[data-dshm-flight], .dshm-flight-ghost').length, op:getComputedStyle([...document.querySelectorAll('[data-message-bubble]')].pop()).opacity})`))

  // 6. Reduced motion
  await fresh(); await c.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  await delay(100)
  console.log('REDUCED state', await c.evaluate("window.__DSH_MOTION__.getState()"))
  await sendViaReplay(); await delay(420)
  console.log('REDUCED mid', await c.evaluate(`({active:window.__DSH_MOTION__.getState().active, clone:!!document.querySelector('[data-dshm-flight]'), op:getComputedStyle([...document.querySelectorAll('[data-message-bubble]')].pop()).opacity})`))
  await c.send('Emulation.setEmulatedMedia', { features: [] })

  // 7. Two rapid sends
  await fresh();
  await sendViaReplay(); await delay(150); await sendViaReplay(); await delay(260)
  console.log('TWO mid', await c.evaluate(`({state:window.__DSH_MOTION__.getState(), userRows:document.querySelectorAll('.pv-user').length, clones:document.querySelectorAll('[data-dshm-flight]').length})`))
  await delay(800)
  console.log('TWO end', await c.evaluate(`(() => { const bs=[...document.querySelectorAll('[data-message-bubble]')]; return {active:window.__DSH_MOTION__.getState().active, clones:document.querySelectorAll('[data-dshm-flight], .dshm-flight-ghost').length, ops:bs.map(b=>getComputedStyle(b).opacity)} })()`))
} finally { await c.close() }
