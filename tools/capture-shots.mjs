import { launch, delay } from './cdp.mjs'
import { pageUrl, shotPath } from './paths.mjs'
const c = await launch()

const PREVIEW_LIGHT = pageUrl('preview/index.html') + '?mode=balanced&skin=1&theme=light'
const PREVIEW_DARK = pageUrl('preview/index.html') + '?mode=balanced&skin=1&theme=dark'

async function flight() {
  return c.evaluate('window.__DSH_MOTION__ && window.__DSH_MOTION__._internal.getFlight ? window.__DSH_MOTION__._internal.getFlight() : null')
}

async function captureMoment(out, label, condition, maxMs = 1800) {
  await c.navigate(PREVIEW_LIGHT)
  await delay(420)
  await c.evaluate("document.getElementById('pv-replay').click()")
  const started = Date.now()
  let fl = null
  let matched = false
  while (Date.now() - started < maxMs) {
    fl = await flight()
    if (fl && condition(fl)) { matched = true; break }
    await delay(3)
  }
  if (!matched) throw new Error(label + ': flight never reached requested moment; last=' + JSON.stringify(fl))
  await c.screenshot(shotPath(out))
  console.log(label, JSON.stringify({
    phase: fl.phase, elapsed: fl.elapsed, x: fl.x, y: fl.y, scaleX: fl.scaleX, scaleY: fl.scaleY,
    forward: fl.forward, pop: fl.pop, stretch: fl.stretch, squash: fl.squash, over: fl.over, errorX: fl.errorX, errorY: fl.errorY,
  }))
}

try {
  await c.navigate(PREVIEW_LIGHT)
  await delay(650)
  await c.screenshot(shotPath('preview-light.png'))

  // Deterministic snapshots: forward launch (already moving + stretched),
  // the top of the forward arc (squashed), and the glide into the right slot.
  await captureMoment('sequence-1-lift.png', 'launch', (f) => f.phase === 'flight' && f.elapsed >= 44 && f.forward >= 0.6 && f.stretch > 0.025)
  await captureMoment('sequence-2-glide.png', 'apex', (f) => f.phase === 'flight' && f.over >= 0.92 && f.squash > 0.06)
  await captureMoment('sequence-3-land.png', 'descend', (f) => f.phase === 'flight' && Math.abs(f.errorX) <= 3.5 && f.errorY <= -10 && f.errorY >= -26)
  await delay(800)
  await c.screenshot(shotPath('sequence-4-settled.png'))
  console.log('settled state', JSON.stringify(await c.evaluate('window.__DSH_MOTION__.getState()')))

  await c.navigate(PREVIEW_DARK)
  await delay(650)
  await c.screenshot(shotPath('preview-dark.png'))
  console.log('done')
} finally { await c.close() }
