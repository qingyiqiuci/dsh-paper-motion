// Verifies the generated DSH client bundle without depending on DSH itself.
import { launch, delay } from './cdp.mjs'
import { pageUrl } from './paths.mjs'

const c = await launch()
try {
  await c.navigate(pageUrl('tools/client-harness.html'))
  const result = await c.evaluate(`(() => {
    const spec = window.__loadedSpec
    if (!spec) return { error: 'no ModuleLoader.load call captured' }
    const fakeReact = {
      useState(init) { const v = typeof init === 'function' ? init() : init; return [v, () => {}] },
      useEffect(fn) { try { fn() } catch (e) { return undefined } return undefined },
      createElement(type, props, ...children) { return { type, props: props || {}, children: children.flat() } },
    }
    const mod = spec.factory((id) => {
      if (id === 'react') return fakeReact
      throw new Error('unexpected require: ' + id)
    })
    const themeCalls = []
    let skinDisposerCalls = 0
    const theme = {
      overrideTokens(source, tokens) {
        themeCalls.push({ source, count: Object.keys(tokens).length, sample: tokens['--dsw-alias-bg-base'] })
        return () => { skinDisposerCalls += 1 }
      },
    }
    const slots = []
    let cleanup = null
    const ctx = {
      get(name) { return name === 'theme' ? theme : undefined },
      inject() {},
      effect(fn) { cleanup = fn(); return () => cleanup && cleanup() },
      on() { return () => {} },
      slots: {
        inject(name, fn) { return fn() },
        register(options, component) { slots.push({ options, component }); return () => {} },
      },
    }
    mod.apply(ctx)
    const runtime = window.__DSH_MOTION__
    const afterApply = {
      id: spec.id,
      exports: Object.keys(mod),
      inject: mod.inject,
      style: !!document.querySelector('style[data-dsh-motion-style]'),
      styleLen: (document.querySelector('style[data-dsh-motion-style]') || {}).textContent?.length || 0,
      htmlAttrs: {
        motion: document.documentElement.getAttribute('data-dsh-motion'),
        skin: document.documentElement.getAttribute('data-dsh-motion-skin'),
        intensity: document.documentElement.getAttribute('data-dsh-motion-intensity'),
      },
      sendMarked: document.querySelector('[data-composer-card] button').hasAttribute('data-dshm-send'),
      themeCalls: themeCalls.slice(),
      slots: slots.map(s => ({ id: s.options.id, order: s.options.order, name: s.options.name, componentType: typeof s.component })),
      state: runtime && runtime.getState(),
    }
    // Render the settings row with the tiny hook stub.
    let rendered = null
    try { rendered = slots[0].component() } catch (e) { rendered = { error: String(e) } }
    const flatten = (node) => {
      if (!node) return ''
      if (typeof node === 'string' || typeof node === 'number') return String(node)
      return (node.children || []).map(flatten).join(' ')
    }
    const settingsText = flatten(rendered).replace(/\\s+/g, ' ').trim()
    // Skin toggle should release the previous override and install a new one.
    runtime.setPrefs({ skin: false })
    const afterSkinOff = { themeCalls: themeCalls.length, skinDisposerCalls, skinAttr: document.documentElement.getAttribute('data-dsh-motion-skin') }
    runtime.setPrefs({ skin: true })
    const afterSkinOn = { themeCalls: themeCalls.length, skinAttr: document.documentElement.getAttribute('data-dsh-motion-skin') }
    cleanup()
    const afterCleanup = {
      runtimeOnWindow: !!window.__DSH_MOTION__,
      motionAttr: document.documentElement.getAttribute('data-dsh-motion'),
      skinDisposerCalls,
    }
    return { afterApply, settingsText, afterSkinOff, afterSkinOn, afterCleanup }
  })()`)
  console.log(JSON.stringify(result, null, 2))
  if (result.error) process.exitCode = 1
} finally {
  await c.close()
}
