// DSH-shaped media + Lexical block-editor flight checks.
//
// Real DSH composes inside a Lexical <p> (Range over the block reports the
// whole column width) and renders user images in a separate attachment rail
// above the text bubble, with image-only messages having NO
// [data-message-bubble] at all. This harness mirrors that DOM so we catch
// both regressions that the flat preview composer cannot see.
import { launch, delay } from './cdp.mjs'
import { pageUrl } from './paths.mjs'

const c = await launch()
const URL = pageUrl('tools/media-harness.html')

async function runScenario(setup) {
  await c.navigate(URL)
  await delay(180)
  const result = await c.evaluate(`(async () => {
    const m = window.__media
    const runtime = window.__DSH_MOTION__
    const opts = ${JSON.stringify(setup)}
    m.setDraft(opts.text || '')
    m.setRail(opts.composerImages || [])
    // Let the browser lay out the pending thumbnail rail before measuring.
    await new Promise((r) => requestAnimationFrame(r))
    const draft = m.draftTextRect()
    const rail = m.railRect()
    const editorBox = m.editor.getBoundingClientRect()
    const editorCenter = { cx: editorBox.left + editorBox.width / 2, cy: editorBox.top + editorBox.height / 2 }
    m.sendGesture()

    // Host accepts the send: composer clears immediately and the row mounts
    // in the next mutation (we mount synchronously here for determinism).
    m.setDraft('')
    m.setRail([])
    if (opts.transientBelow) {
      // DSH can mount the new row a few px BELOW the draft until tail scroll
      // catches up. Reproduce that transient here: the forward launch must
      // not flip downward because of it.
      const row = m.mountUser({ text: opts.text || '', srcs: opts.messageImages || [] })
      const bubble = row.querySelector('[data-message-bubble]')
      const br = bubble.getBoundingClientRect()
      const bubbleCy = br.top + br.height / 2
      row.style.position = 'relative'
      row.style.top = ((draft.cy + opts.transientBelow) - bubbleCy).toFixed(1) + 'px'
      setTimeout(() => { row.style.top = '0px' }, 35)
    } else {
      m.mountUser({ text: opts.text || '', srcs: opts.messageImages || [] })
    }
    let echoRow = null
    if (opts.echo) {
      echoRow = m.mountUser({ text: opts.text || '', srcs: opts.messageImages || [] })
    }

    // MutationObserver runs as a microtask; by the next microtask checkpoint
    // the runtime has painted the flight's t=0 frame. Capture that exact pose
    // before any animation frame advances it.
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    function snap() {
      const clone = document.querySelector('[data-dshm-flight]')
      const fl = runtime._internal.getFlight()
      const rows = [...m.flow.querySelectorAll('.flowItem')]
      const target = rows[rows.length - 1]
      const stack = target ? target.querySelector('.userStack') : null
      const cr = clone ? clone.getBoundingClientRect() : null
      const inner = clone ? clone.querySelector('[data-message-bubble]') : null
      const ib = inner ? inner.getBoundingClientRect() : null
      return {
        t: performance.now(),
        clone: cr ? { x: cr.x, y: cr.y, width: cr.width, height: cr.height, cx: cr.x + cr.width / 2, cy: cr.y + cr.height / 2 } : null,
        inner: ib ? { cx: ib.x + ib.width / 2, cy: ib.y + ib.height / 2, width: ib.width, height: ib.height } : null,
        cloneImgs: clone ? [...clone.querySelectorAll('img')].map((im) => ({ src: im.getAttribute('src'), complete: im.complete, naturalWidth: im.naturalWidth })) : [],
        cloneHasAttachments: !!(clone && clone.querySelector('[data-message-attachments]')),
        targetStackOpacity: stack ? getComputedStyle(stack).opacity : null,
        targetInlineOpacity: stack ? stack.style.opacity : null,
        targetHasMedia: !!(stack && stack.querySelector('[data-message-attachments]')),
        targetHasBubble: !!(target && target.querySelector('[data-message-bubble]')),
        layerChildren: document.querySelectorAll('.dshm-layer > *').length,
        shadow: document.querySelector('.dshm-flight-shadow') ? {
          radius: getComputedStyle(document.querySelector('.dshm-flight-shadow')).borderRadius,
          opacity: getComputedStyle(document.querySelector('.dshm-flight-shadow')).opacity,
        } : null,
        fl,
      }
    }

    const first = snap()
    const samples = []
    if (echoRow && !opts.noEchoReplace) {
      setTimeout(() => {
        m.mountUser({ text: opts.text || '', srcs: opts.messageImages || [] })
      }, opts.echoDelay || 70)
    }
    const started = performance.now()
    await new Promise((resolve) => {
      function tick() {
        const s = snap()
        samples.push(s)
        const still = runtime._internal.getFlight()
        if ((samples.length > 1 && !still && !document.querySelector('[data-dshm-flight]')) || performance.now() - started > 1600) {
          resolve()
          return
        }
        requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })
    await new Promise((r) => setTimeout(r, 35))
    const finalRows = [...m.flow.querySelectorAll('.flowItem')]
    const finals = finalRows.map((row) => {
      const stack = row.querySelector('.userStack')
      return {
        opacity: stack ? getComputedStyle(stack).opacity : null,
        inlineOpacity: stack ? stack.style.opacity : null,
        hasMedia: !!(stack && stack.querySelector('[data-message-attachments]')),
        hasBubble: !!(row.querySelector('[data-message-bubble]')),
      }
    })
    return {
      opts, draft, rail, editorCenter,
      first,
      samples: samples.map((s) => ({
        dt: +(s.t - started).toFixed(1),
        clone: s.clone,
        inner: s.inner,
        targetStackOpacity: s.targetStackOpacity,
        targetHasMedia: s.targetHasMedia,
        targetHasBubble: s.targetHasBubble,
        layerChildren: s.layerChildren,
        shadow: s.shadow,
        fl: s.fl,
      })),
      finals,
      endActive: runtime.getState().active,
      endLayerChildren: document.querySelectorAll('.dshm-layer > *').length,
    }
  })()`)
  return result
}

function assert(cond, msg, detail) {
  if (!cond) throw new Error(msg + (detail === undefined ? '' : ': ' + JSON.stringify(detail)))
}

try {
  // 1. Lexical-like block editor: start centre must follow the glyphs, not
  //    the full-width <p>/editor column.
  {
    const text = '我一开始看到这个东西就在箭头所指位置'
    const r = await runScenario({ text })
    const blockOffset = Math.abs(r.editorCenter.cx - r.draft.cx)
    assert(blockOffset > 100, 'harness setup did not create a wide block-vs-text offset', r)
    assert(r.draft && r.draft.width > 100 && r.draft.width < 320, 'sanity: draft text rect should be tight around 20 chars', r.draft)
    assert(r.first.clone, 'text-only flight did not start')
    assert(Math.abs(r.first.clone.cx - r.draft.cx) <= 1.5, 'block-editor text bubble did not start over actual glyphs (x)', { clone: r.first.clone, draft: r.draft, blockOffset })
    assert(Math.abs(r.first.clone.cy - r.draft.cy) <= 1.5, 'block-editor text bubble did not start over actual glyphs (y)', { clone: r.first.clone, draft: r.draft })
    assert(r.first.fl && r.first.fl.vy < -1000, 'text-only flight did not carry forward velocity', r.first.fl)
    await delay(20)
    // flight completes within the scenario wait
    console.log('MEDIA-TEXT-START', JSON.stringify({
      blockOffset: +blockOffset.toFixed(1), draftWidth: +r.draft.width.toFixed(1), draftCx: +r.draft.cx.toFixed(1),
      cloneCx: +r.first.clone.cx.toFixed(1), cloneCy: +r.first.clone.cy.toFixed(1),
      endActive: r.endActive, endLayerChildren: r.endLayerChildren, targetOpacity: r.finals[0].opacity,
    }))
    assert(!r.endActive && r.endLayerChildren === 0 && r.finals[0].opacity === '1', 'text-only flight did not hand off cleanly', r.finals)
  }

  // 2. Image + caption: the entire message stack (picture + bubble) flies as
  //    one clone; the caption's inner bubble starts exactly over the draft
  //    glyphs, and the real stack is hidden until landing.
  {
    const text = '把这张图也一起发出去'
    const r = await runScenario({ text, composerImages: ['A'], messageImages: ['A'] })
    const cl = r.samples.find((s) => s.clone)
    assert(r.first.clone && r.first.fl && r.first.fl.hasMedia, 'image+caption flight did not start', r.first)
    assert(r.first.cloneImgs.length === 1 && r.first.cloneHasAttachments, 'image+caption clone lost the image/attachment rail', r.first)
    assert(r.first.cloneImgs[0].src && r.first.cloneImgs[0].src.length > 20, 'cloned image lost its src', r.first.cloneImgs)
    assert(r.first.targetStackOpacity === '0' && r.first.targetHasMedia && r.first.targetHasBubble, 'whole media stack was not hidden for flight', r.first)
    assert(r.first.inner, 'clone missing inner caption bubble', r.first)
    assert(Math.abs(r.first.inner.cx - r.draft.cx) <= 1.5, 'caption text did not materialise over the draft glyphs (x)', { inner: r.first.inner, draft: r.draft })
    assert(Math.abs(r.first.inner.cy - r.draft.cy) <= 1.5, 'caption text did not materialise over the draft glyphs (y)', { inner: r.first.inner, draft: r.draft })
    assert(r.samples.some((s) => s.fl && s.fl.hasMedia), 'trace lost media flag')
    assert(r.first.shadow && r.first.shadow.radius !== '0px', 'stack shadow has square corners', r.first.shadow)
    assert(r.finals.length === 1 && r.finals[0].opacity === '1' && r.finals[0].hasMedia && r.finals[0].hasBubble, 'media stack not restored after landing', r.finals)
    assert(!r.endActive && r.endLayerChildren === 0, 'image+caption flight left clone/layer residue', { active: r.endActive, children: r.endLayerChildren })
    const fSamples = r.samples.filter((s) => s.fl)
    const maxOver = Math.max(...fSamples.map((s) => s.fl.targetY - s.fl.y))
    console.log('MEDIA-TEXT-IMAGE', JSON.stringify({
      draft: { cx: +r.draft.cx.toFixed(1), cy: +r.draft.cy.toFixed(1), w: +r.draft.width.toFixed(1) },
      cloneInner: r.first.inner && { cx: +r.first.inner.cx.toFixed(1), cy: +r.first.inner.cy.toFixed(1) },
      cloneOuter: r.first.clone && { w: +r.first.clone.width.toFixed(1), h: +r.first.clone.height.toFixed(1) },
      imgSrc: !!(r.first.cloneImgs[0] && r.first.cloneImgs[0].src), shadowRadius: r.first.shadow && r.first.shadow.radius,
      targetHiddenAtLaunch: r.first.targetStackOpacity, finalOpacity: r.finals[0].opacity,
      durationMs: fSamples.length ? +fSamples[fSamples.length - 1].fl.elapsed.toFixed(0) : null,
      maxOverAboveTarget: +maxOver.toFixed(1), peakScaleY: +Math.max(...fSamples.map((s) => s.fl.scaleY)).toFixed(3),
      endActive: r.endActive, layer: r.endLayerChildren,
    }))
  }

  // 3. Image-only: DSH renders no [data-message-bubble] at all. The flight
  //    must still be captured from the composer thumbnails, start around the
  //    attachment preview (scaled), carry the cloned image, and restore the
  //    attachment-only stack.
  {
    const r = await runScenario({ text: '', composerImages: ['B'], messageImages: ['B'] })
    assert(r.rail, 'harness has no rail rect')
    assert(r.first.clone && r.first.fl && r.first.fl.hasMedia, 'image-only flight did not start', r.first)
    assert(r.first.fl.phase === 'flight', 'unexpected debug shape', r.first.fl)
    assert(r.first.cloneImgs.length === 1 && r.first.cloneHasAttachments, 'image-only clone missing image', r.first)
    assert(r.first.targetHasMedia && !r.first.targetHasBubble, 'harness target should be attachment-only with no bubble marker', r.first)
    assert(r.first.targetStackOpacity === '0', 'image-only target stack was not hidden', r.first)
    assert(Math.abs(r.first.clone.cx - r.rail.cx) <= 1.5, 'image-only clone did not start at composer thumbnail (x)', { clone: r.first.clone, rail: r.rail })
    assert(Math.abs(r.first.clone.cy - r.rail.cy) <= 1.5, 'image-only clone did not start at composer thumbnail (y)', { clone: r.first.clone, rail: r.rail })
    assert(Math.abs(r.first.clone.width - 240 * 0.32) <= 2.5, 'image-only clone did not materialise at thumbnail-fit scale', { w: r.first.clone.width, scale: r.first.fl.startScale })
    assert(r.finals.length === 1 && r.finals[0].opacity === '1' && r.finals[0].hasMedia && !r.finals[0].hasBubble, 'image-only target not restored', r.finals)
    assert(!r.endActive && r.endLayerChildren === 0, 'image-only flight left residue', { active: r.endActive, children: r.endLayerChildren })
    const fSamples = r.samples.filter((s) => s.fl)
    const maxOver = Math.max(...fSamples.map((s) => s.fl.targetY - s.fl.y))
    console.log('MEDIA-IMAGE-ONLY', JSON.stringify({
      rail: { cx: +r.rail.cx.toFixed(1), cy: +r.rail.cy.toFixed(1), w: +r.rail.width.toFixed(1) },
      clone0: { cx: +r.first.clone.cx.toFixed(1), cy: +r.first.clone.cy.toFixed(1), w: +r.first.clone.width.toFixed(1), h: +r.first.clone.height.toFixed(1) },
      startScale: r.first.fl.startScale,
      frames: fSamples.length,
      durationMs: fSamples.length ? +fSamples[fSamples.length - 1].fl.elapsed.toFixed(0) : null,
      maxOverAboveTarget: +maxOver.toFixed(1), peakScaleY: +Math.max(...fSamples.map((s) => s.fl.scaleY)).toFixed(3),
      endActive: r.endActive, layer: r.endLayerChildren, finalOpacity: r.finals[0].opacity,
    }))
  }

  // 4. Submission echo -> durable replacement with images during flight.
  //    Both the echo and durable stack must be hidden while only one clone
  //    flies; completion restores whichever rows remain.
  {
    const text = '回显换成持久消息也别断'
    const r = await runScenario({ text, composerImages: ['A'], messageImages: ['A'], echo: true, echoDelay: 90 })
    assert(r.first.fl && r.first.fl.hasMedia && r.samples.length > 4, 'echo image flight did not run', { first: r.first })
    assert(r.finals.length >= 1 && r.finals.every((f) => f.opacity === '1'), 'echo->durable left a hidden stack behind', r.finals)
    assert(!r.endActive && r.endLayerChildren === 0, 'echo->durable left clone residue', { active: r.endActive, children: r.endLayerChildren })
    console.log('MEDIA-ECHO-SWAP', JSON.stringify({ rows: r.finals.length, opacity: r.finals.map((f) => f.opacity), endActive: r.endActive, layer: r.endLayerChildren }))
  }

  // 5. DSH sometimes mounts the target row a few px BELOW the draft until its
  //    tail scroll catches up. That transient must never flip the forward
  //    launch downward (the "direction reversed" regression).
  {
    const text = '方向不能因为瞬时位置反掉'
    const r = await runScenario({ text, transientBelow: 22 })
    assert(r.first.fl, 'direction-guard flight did not start', r.first)
    assert(r.first.fl.dirY === -1, 'transient target below draft flipped launch direction downward', r.first.fl)
    assert(r.first.fl.vy < 0, 'initial vertical visual velocity was not upward', r.first.fl)
    assert(r.finals.length === 1 && r.finals[0].opacity === '1', 'direction-guard target was not restored', r.finals)
    assert(!r.endActive && r.endLayerChildren === 0, 'direction-guard flight left residue', { active: r.endActive, children: r.endLayerChildren })
    console.log('MEDIA-DIRECTION-GUARD', JSON.stringify({
      transientBelow: 22,
      dirY: r.first.fl.dirY,
      initialVy: r.first.fl.vy,
      finalOpacity: r.finals[0].opacity,
      endActive: r.endActive,
      layer: r.endLayerChildren,
    }))
  }

  console.log('MEDIA OK')
} finally {
  await c.close()
}
