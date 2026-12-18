// Extra runtime tests: wheel / typing interruption and echo -> durable replacement.
import { launch, delay } from './cdp.mjs'
import { pageUrl } from './paths.mjs'

const URL = pageUrl('preview/index.html') + '?mode=balanced&skin=1&theme=light'
const c = await launch()
const fresh = async () => { await c.navigate(URL); await delay(350) }
const replay = () => c.evaluate("document.getElementById('pv-replay').click()")
const snap = () => c.evaluate(`(() => ({
  active: window.__DSH_MOTION__.getState().active,
  clones: document.querySelectorAll('[data-dshm-flight], .dshm-flight-ghost').length,
  ops: [...document.querySelectorAll('[data-message-bubble]')].map(b => getComputedStyle(b).opacity),
}))()`)

try {
  // Wheel interrupts an in-flight delivery.
  await fresh(); await replay(); await delay(300)
  console.log('wheel before', await snap())
  await c.evaluate("document.getElementById('pv-flow').dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 120 }))")
  await delay(80)
  console.log('wheel after ', await snap())

  // Typing in the composer interrupts an in-flight delivery.
  await fresh(); await replay(); await delay(300)
  console.log('typing before', await snap())
  await c.evaluate("(() => { const i = document.getElementById('pv-input'); i.focus(); i.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })) })()")
  await delay(80)
  console.log('typing after ', await snap())

  // Echo -> durable swap: append a duplicate row mid-flight and ensure the
  // flight adopts it, reveals it at the end and never hides either bubble.
  await fresh(); await replay(); await delay(260)
  console.log('swap before', await snap())
  await c.evaluate(`(() => {
    const flow = document.getElementById('pv-flow')
    const row = document.createElement('article')
    row.className = 'pv-flow-item pv-user'
    row.setAttribute('data-chat-flow-kind', 'user')
    row.setAttribute('data-chat-flow-key', 'preview-durable-test')
    const b = document.createElement('div')
    b.className = 'pv-bubble'
    b.setAttribute('data-message-bubble', '')
    b.textContent = '把今天的心情，写成一小段温柔的话。'
    row.appendChild(b)
    flow.appendChild(row)
    document.getElementById('pv-scroll').scrollTop = 1e6
  })()`)
  await delay(140)
  console.log('swap mid   ', await snap())
  await delay(750)
  console.log('swap end   ', await c.evaluate(`(() => ({
    active: window.__DSH_MOTION__.getState().active,
    clones: document.querySelectorAll('[data-dshm-flight], .dshm-flight-ghost').length,
    ops: [...document.querySelectorAll('[data-message-bubble]')].map(b => getComputedStyle(b).opacity),
    seen: [...document.querySelectorAll('.pv-user')].map(r => r.getAttribute('data-dshm-seen')),
  }))()`))
} finally {
  await c.close()
}
