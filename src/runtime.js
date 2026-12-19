/* Paper Motion runtime — classic script, no dependencies.
 *
 * Claude's send motion, calibrated against a real recording and adapted for
 * DSH's wide desktop layout:
 *   - emerge immediately at full message scale around the draft text. There is
 *     no idle hold: the bubble is already moving on its first visible frame.
 *   - forward launch: an initial velocity impulse carries the bubble forward/up
 *     into the conversation (plus a small toward-destination component) while
 *     it swells slightly toward the viewer. The impulse decays smoothly and
 *     the underlying springs keep tracking the live destination.
 *   - fly: two analytic springs converge on the destination. X is critically
 *     damped so a far-right bubble never reads as a sideways projectile or
 *     clips the viewport; Y keeps the softer Claude landing spring.
 *   - jelly: forward speed stretches the bubble, the top of the forward arc
 *     squashes it, and both relax as it settles.
 *   - interruptible: any new press, wheel, Escape, or reduced-motion change
 *     cancels an in-flight delivery and reveals the destination immediately.
 *   - restraint: three intensities; calm is crisp, lively pushes the forward
 *     impulse and jelly further.
 *
 * Claude's neutral palette lives in CLAUDE_TOKENS and motion.css. Typography
 * stays native: no serif override, no downloaded fonts.
 */
;(function (global) {
  'use strict'

  var STORAGE_KEY = 'dshm.prefs.v1'
  var PREFS_EVENT = 'dshm:prefs'
  var PENDING_TTL = 1800
  var DEDUPE_TTL = 2600

  var DEFAULT_PREFS = Object.freeze({
    enabled: true,
    skin: true,
    intensity: 'balanced',
  })

  /* Each intensity is a complete choreography, not just a speed multiplier.
   *   forwardScale / forwardTau : strength and decay (s) of the forward launch
   *                              impulse (up into the chat + toward the target)
   *   pop / popTau             : forward scale swell toward the viewer (s)
   *   omega / zeta             : analytic landscape springs (rad/s, damping ratio)
   *   stretch/squash/widen     : jelly strain from forward speed / arc apex
   *   fadeMs                   : opacity fade-in; motion starts at t=0. */
  var INTENSITY = Object.freeze({
    calm: Object.freeze({
      forwardScale: 0.60, forwardTau: 0.055, pop: 0.035, popTau: 0.050,
      fadeMs: 60, opacityFloor: 0.35, overUnit: 0.50,
      omegaX: 24, zetaX: 1.0,
      omegaY: 22, zetaY: 1.0,
      stretch: 0.045, squash: 0, widen: 0.10,
      settlePx: 1.2, settleVel: 36, maxMs: 760,
    }),
    balanced: Object.freeze({
      forwardScale: 1.0, forwardTau: 0.075, pop: 0.055, popTau: 0.048,
      fadeMs: 75, opacityFloor: 0.35, overUnit: 0.50,
      omegaX: 22, zetaX: 1.0,
      omegaY: 17.4, zetaY: 0.715,
      stretch: 0.085, squash: 0.085, widen: 0.12,
      settlePx: 1.2, settleVel: 36, maxMs: 960,
    }),
    lively: Object.freeze({
      forwardScale: 1.20, forwardTau: 0.085, pop: 0.075, popTau: 0.055,
      fadeMs: 85, opacityFloor: 0.35, overUnit: 0.50,
      omegaX: 26, zetaX: 1.0,
      omegaY: 17.0, zetaY: 0.60,
      stretch: 0.110, squash: 0.100, widen: 0.15,
      settlePx: 1.3, settleVel: 38, maxMs: 1150,
    }),
  })

  /* Semantic DSH tokens overridden through ctx.theme.overrideTokens(). Every
   * entry is a { light, dark } pair because the theme runtime validates them
   * and hot-swaps the active palette without re-applying the plugin. */
  var CLAUDE_TOKENS = Object.freeze({
    // Claude Desktop CDS surface / ink ladder (reverse-engineered production
    // values): light canvas #fcfcfb, sidebar #f9f9f7, cards #ffffff; dark
    // canvas #151515, sidebar #0b0b0b, cards #1a1a19, popovers #2c2c2a.
    '--dsw-alias-bg-base': { light: '#fcfcfb', dark: '#151515' },
    '--dsw-alias-bg-layer-1': { light: '#ffffff', dark: '#1a1a19' },
    '--dsw-alias-bg-layer-2': { light: '#ffffff', dark: '#20201f' },
    '--dsw-alias-bg-layer-3': { light: '#ffffff', dark: '#2c2c2a' },
    '--dsw-alias-bg-module-platform': { light: '#f3f3f0', dark: '#20201f' },
    '--dsw-alias-bg-overlay': { light: '#eae9e4', dark: '#2c2c2a' },
    '--dsw-alias-bg-document-preview': { light: '#f9f9f7', dark: '#1a1a19' },
    '--dsw-alias-label-document-preview': { light: '#52514e', dark: '#c3c2b7' },
    '--dsw-alias-bg-skeleton': { light: 'rgba(11, 11, 11, 0.05)', dark: 'rgba(255, 255, 255, 0.06)' },
    '--dsw-alias-card-fill': { light: '#f6f6f4', dark: '#20201f' },
    '--dsw-alias-card-fill-hover': { light: '#f0efec', dark: '#2c2c2a' },
    '--dsw-alias-label-primary': { light: '#0b0b0b', dark: '#f0efec' },
    '--dsw-alias-label-secondary': { light: '#52514e', dark: '#c3c2b7' },
    '--dsw-alias-label-tertiary': { light: '#898781', dark: '#898781' },
    '--dsw-alias-label-caption': { light: '#a5a49a', dark: '#6d6b67' },
    '--dsw-alias-label-primary-foreground': { light: '#ffffff', dark: '#0b0b0b' },
    '--dsw-alias-border-l1': { light: 'rgba(11, 11, 11, 0.05)', dark: 'rgba(255, 255, 255, 0.06)' },
    '--dsw-alias-border-l2': { light: 'rgba(11, 11, 11, 0.10)', dark: 'rgba(255, 255, 255, 0.10)' },
    '--dsw-alias-border-l3': { light: 'rgba(11, 11, 11, 0.16)', dark: 'rgba(255, 255, 255, 0.16)' },
    '--dsw-alias-border-l4': { light: 'rgba(11, 11, 11, 0.22)', dark: 'rgba(255, 255, 255, 0.24)' },
    '--dsw-alias-interactive-bg-hover': { light: 'rgba(11, 11, 11, 0.05)', dark: 'rgba(255, 255, 255, 0.06)' },
    '--dsw-alias-interactive-bg-hover-solid': { light: '#f0efec', dark: '#2c2c2a' },
    '--dsw-alias-interactive-bg-active': { light: 'rgba(11, 11, 11, 0.10)', dark: 'rgba(255, 255, 255, 0.10)' },
    '--dsw-alias-button-info-fill': { light: '#d97757', dark: '#d97757' },
    '--dsw-alias-button-info-hover': { light: '#cc5a36', dark: '#e08264' },
    '--dsw-alias-button-primary-fill': { light: '#0b0b0b', dark: '#f0efec' },
    '--dsw-alias-button-primary-hover': { light: '#2c2c2a', dark: '#d2d1c7' },
    '--dsw-alias-button-floating-fill': { light: '#ffffff', dark: '#2c2c2a' },
    '--dsw-alias-button-floating-hover': { light: '#f3f3f0', dark: '#383835' },
    '--dsw-alias-appearance-selected-fill': { light: '#f3f3f0', dark: '#2c2c2a' },
    '--dsw-alias-appearance-selected-border': { light: 'rgba(198, 97, 63, 0.55)', dark: 'rgba(217, 119, 87, 0.62)' },
    '--dsw-alias-state-business-primary': { light: '#c6613f', dark: '#d97757' },
    '--dsw-alias-state-business-tertiary': { light: 'rgba(198, 97, 63, 0.10)', dark: 'rgba(217, 119, 87, 0.16)' },
    '--dsw-alias-link': { light: '#c6613f', dark: '#d97757' },
    '--dsw-alias-markdown-inline-code': { light: '#f0efec', dark: '#2c2c2a' },
    '--dsw-alias-markdown-code-block': { light: '#f9f9f7', dark: '#0d0d0d' },
    '--dsw-alias-markdown-code-block-banner': { light: '#f0efec', dark: '#1a1a19' },
    '--dsw-alias-markdown-code-segment-selected': { light: '#e4e3dd', dark: '#2c2c2a' },
    '--dsw-alias-markdown-code-segment-unselected': { light: '#f3f3f0', dark: '#1a1a19' },
    '--dsw-alias-toast-bg': { light: '#141413', dark: '#2c2c2a' },
    '--dsw-alias-tooltip-bg': { light: '#141413', dark: '#2c2c2a' },
    '--dsw-alias-bg-mask-1': { light: 'rgba(11, 11, 11, 0.28)', dark: 'rgba(0, 0, 0, 0.55)' },
    '--dsw-menu-backdrop-filter': { light: 'none', dark: 'none' },
    '--dsw-menu-surface-fill': { light: '#ffffff', dark: '#2c2c2a' },
    '--dsw-alias-menu-group-header-fill': { light: '#f6f6f4', dark: '#343432' },
    '--dsw-specific-sidebar-fill': { light: '#f9f9f7', dark: '#0b0b0b' },
    '--dsw-specific-sidebar-nav-item-active': { light: '#e1e1df', dark: '#232323' },
    '--dsw-specific-sidebar-nav-item-active-accent': { light: '#d2d1c7', dark: '#383835' },
    '--dsw-specific-input-major': { light: '#ffffff', dark: '#20201f' },
    '--dsw-specific-selector': { light: '#f3f3f0', dark: '#20201f' },
    '--dsw-specific-bubble': { light: '#f0f0ef', dark: '#212121' },
    '--dsw-specific-menu': { light: '#ffffff', dark: '#2c2c2a' },
  })

  function normalizePrefs(input) {
    var value = input && typeof input === 'object' ? input : {}
    var intensity = value.intensity === 'calm' || value.intensity === 'lively' ? value.intensity : 'balanced'
    return {
      enabled: value.enabled !== false,
      skin: value.skin !== false,
      intensity: intensity,
    }
  }

  function readStoredPrefs(storage) {
    try {
      var raw = storage && storage.getItem(STORAGE_KEY)
      if (raw) return normalizePrefs(JSON.parse(raw))
    } catch (_) { /* private mode / corrupt value: fall back to defaults */ }
    return normalizePrefs(null)
  }

  function systemReducedMotion(win) {
    try {
      return !!(win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches)
    } catch (_) {
      return false
    }
  }

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value))
  }

  function isElement(node) {
    return !!node && node.nodeType === 1
  }

  function isComposerEditor(node) {
    if (!isElement(node)) return false
    if (node.isContentEditable) return true
    var role = node.getAttribute && node.getAttribute('role')
    return role === 'textbox' && !!node.closest && !!node.closest('[data-composer-card]')
  }

  function readDraft(editor) {
    return String(editor.innerText || editor.textContent || '').replace(/\u00a0/g, ' ').trim()
  }

  function textKey(value) {
    return String(value || '').replace(/\s+/g, '').toLowerCase()
  }

  /* Exact when possible, tolerant when DSH renders reference chips or collapses
   * whitespace so the visible bubble text differs from the raw draft. */
  function sameText(left, right) {
    var a = textKey(left)
    var b = textKey(right)
    if (!a || !b) return false
    if (a === b) return true
    if (a.indexOf(b) >= 0 || b.indexOf(a) >= 0) return true
    var n = Math.min(6, a.length, b.length)
    return n >= 4 && a.slice(0, n) === b.slice(0, n)
  }

  function createRuntime(options) {
    options = options || {}
    var win = options.win || global
    var doc = options.doc || (win && win.document)
    if (!doc) throw new Error('dsh-motion: document is required')

    var storage = options.storage
    if (storage === undefined) {
      try { storage = win.localStorage } catch (_) { storage = null }
    }

    var prefs = readStoredPrefs(storage)
    var started = false
    var disposed = false
    var layer = null
    var pending = null
    var preparing = null
    var active = null
    var lastFlight = null
    var press = null
    var observer = null
    var media = null
    var skinApplier = null
    var listeners = new Set()
    var flightSeq = 0
    var scrollGlide = null

    var SCROLL_GLIDE_MIN_PX = 8
    var SCROLL_GLIDE_TOLERANCE = 1.5
    // Critically damped follow spring (rad/s). Fixed stiffness keeps velocity
    // continuous when DSH retargets the floor mid-glide.
    var SCROLL_SPRING_OMEGA = 17.5
    // A whole-answer focus jump travels a few thousand pixels; a softer
    // critically damped spring keeps it readable instead of snapping.
    var SCROLL_ANSWER_OMEGA = 9.4
    var TURN_FOCUS_QUIET_MS = 150
    var TURN_FOCUS_MODES = {
      'two-thirds': 1 / 3, // answer top at 1/3 from the top: answer fills lower 2/3
      half: 0.5,           // answer occupies lower half, process above half
    }
        var turnFocus = {
          mode: 'two-thirds',
          armed: false,
          running: false,
      sawRunning: false,
      doneForRun: false,
      userDetached: false,
      idleAt: 0,
      lastActivityAt: 0,
      timer: 0,
          focusing: false,
          focusUntil: 0,
          lockTailUntil: 0,
          roundBaseEl: null,
          pinDisabled: false,
          turnNavUntil: 0,
          suppressAutoUntil: 0,
          answerDirty: true,
          lastPinTurnCheckAt: 0,
          lastResult: null,
        }
        // While an answer is streaming, its top edge is held on the reading
        // line instead of bottom-following the growing tail. DSH is still made
        // to believe it is following the floor (virtualTop/virtualHold) so its
        // own followingTail state does not flip mid-turn.
        var streamPin = {
          active: false,
          answer: null,
          turn: null,
          target: null,
        }

    // --- preferences ---------------------------------------------------------

    function motionActive() {
      return started && !disposed && prefs.enabled && !systemReducedMotion(win)
    }

    function intensityConfig() {
      return INTENSITY[prefs.intensity] || INTENSITY.balanced
    }

    function applyDomState() {
      try {
        var root = doc.documentElement
        root.setAttribute('data-dsh-motion', prefs.enabled ? 'on' : 'off')
        root.setAttribute('data-dsh-motion-intensity', prefs.intensity)
        root.setAttribute('data-dsh-motion-skin', prefs.skin ? 'on' : 'off')
        if (doc.body) doc.body.classList.toggle('dshm-skin-on', prefs.skin)
      } catch (_) { /* a torn-down document must never throw into the UI */ }
    }

    function emitPrefs() {
      var snapshot = getPrefs()
      listeners.forEach(function (listener) {
        try { listener(snapshot) } catch (error) { report(error) }
      })
      try {
        var EventCtor = win.CustomEvent || global.CustomEvent
        if (EventCtor) win.dispatchEvent(new EventCtor(PREFS_EVENT, { detail: snapshot }))
      } catch (_) { /* noop */ }
    }

    function savePrefs() {
      try { if (storage) storage.setItem(STORAGE_KEY, JSON.stringify(prefs)) } catch (_) { /* noop */ }
    }

    function getPrefs() {
      return { enabled: prefs.enabled, skin: prefs.skin, intensity: prefs.intensity }
    }

    function setPrefs(patch) {
      prefs = normalizePrefs(Object.assign({}, prefs, patch || {}))
      savePrefs()
      applyDomState()
      if (skinApplier) {
        try { skinApplier(prefs.skin) } catch (error) { report(error) }
      }
      if (!motionActive()) {
        pending = null
        cancelFlight()
        disarmScrollGlide()
      } else {
        ensureScrollGlide()
      }
      emitPrefs()
      return getPrefs()
    }

    function subscribe(listener) {
      if (typeof listener !== 'function') return function () {}
      listeners.add(listener)
      return function () { listeners.delete(listener) }
    }

    function setSkinApplier(fn) {
      skinApplier = typeof fn === 'function' ? fn : null
      if (skinApplier) {
        try { skinApplier(prefs.skin) } catch (error) { report(error) }
      }
    }

    function report(error) {
      try {
        if (win.console && typeof win.console.warn === 'function') {
          win.console.warn('[dsh-motion]', error)
        }
      } catch (_) { /* noop */ }
    }

    // --- lifecycle -----------------------------------------------------------

    function start() {
      if (started) return stop
      disposed = false
      started = true
      applyDomState()
      if (skinApplier) {
        try { skinApplier(prefs.skin) } catch (error) { report(error) }
      }
      ensureLayer()
      markSendButtons(doc)
      doc.addEventListener('pointerdown', onPointerDown, true)
      doc.addEventListener('click', onDocumentClick, true)
      doc.addEventListener('pointerup', onPointerUp, true)
      doc.addEventListener('pointercancel', onPointerUp, true)
      doc.addEventListener('keydown', onKeyDown, true)
      doc.addEventListener('focusin', onComposerFocus, true)
      win.addEventListener('wheel', onWheel, { capture: true, passive: true })
      win.addEventListener('resize', onResize, { passive: true })
      win.addEventListener('blur', onWindowBlur)
      win.addEventListener('storage', onStorage)
      try {
        media = win.matchMedia ? win.matchMedia('(prefers-reduced-motion: reduce)') : null
        if (media && media.addEventListener) media.addEventListener('change', onReducedChange)
      } catch (_) { media = null }
    try {
      var Observer = win.MutationObserver || global.MutationObserver
      observer = new Observer(onMutations)
      observer.observe(doc.documentElement, {
        childList: true, subtree: true,
        attributes: true,
        attributeFilter: ['data-sending', 'aria-label', 'aria-busy', 'data-state', 'data-chat-flow-kind', 'data-chat-group-part', 'data-input-fold', 'data-chat-motion'],
      })
    } catch (error) {
      report(error)
    }
    ensureScrollGlide()
      turnFocus.mode = turnFocus.mode || 'two-thirds'
      turnFocus.running = isTurnRunning()
      turnFocus.armed = turnFocus.running
      turnFocus.sawRunning = turnFocus.running
      turnFocus.doneForRun = false
      turnFocus.userDetached = false
      turnFocus.lockTailUntil = 0
      turnFocus.roundBaseEl = null
      turnFocus.pinDisabled = false
      turnFocus.turnNavUntil = 0
      turnFocus.suppressAutoUntil = 0
      streamPin.active = false
      streamPin.answer = null
      streamPin.turn = null
      streamPin.target = null
      turnFocus.lastActivityAt = nowMs()
      if (turnFocus.running) refreshStreamPin()
      win.setTimeout(function () {
        if (started && !disposed) warmFlightPipeline()
      }, 350)
      win.setTimeout(function () {
        if (started && !disposed) warmFlightPipeline()
      }, 1600)
      return stop
    }

    function stop() {
      if (!started) return
      started = false
      disposed = true
      try {
        doc.removeEventListener('pointerdown', onPointerDown, true)
        doc.removeEventListener('click', onDocumentClick, true)
        doc.removeEventListener('pointerup', onPointerUp, true)
        doc.removeEventListener('pointercancel', onPointerUp, true)
        doc.removeEventListener('keydown', onKeyDown, true)
        doc.removeEventListener('focusin', onComposerFocus, true)
        win.removeEventListener('wheel', onWheel, true)
        win.removeEventListener('resize', onResize)
        win.removeEventListener('blur', onWindowBlur)
        win.removeEventListener('storage', onStorage)
        if (media && media.removeEventListener) media.removeEventListener('change', onReducedChange)
      } catch (_) { /* noop */ }
      if (observer) {
        try { observer.disconnect() } catch (_) { /* noop */ }
        observer = null
      }
      warmFlightToken += 1
      cancelTurnFocusTimer()
      turnFocus.armed = false
      turnFocus.running = false
      turnFocus.focusing = false
      turnFocus.userDetached = false
      turnFocus.lockTailUntil = 0
      turnFocus.roundBaseEl = null
      turnFocus.pinDisabled = false
      turnFocus.turnNavUntil = 0
      turnFocus.suppressAutoUntil = 0
      stopStreamPin(scrollGlide)
      pending = null
      cancelFlight()
      disarmScrollGlide()
      releasePress(false)
      if (skinApplier) {
        try { skinApplier(false) } catch (_) { /* noop */ }
      }
      if (layer && layer.parentNode) layer.parentNode.removeChild(layer)
      layer = null
      try {
        var root = doc.documentElement
        root.removeAttribute('data-dsh-motion')
        root.removeAttribute('data-dsh-motion-intensity')
        root.removeAttribute('data-dsh-motion-skin')
        if (doc.body) doc.body.classList.remove('dshm-skin-on')
      } catch (_) { /* noop */ }
    }

    function ensureLayer() {
      if (layer && layer.isConnected) return layer
      layer = doc.createElement('div')
      layer.className = 'dshm-layer'
      layer.setAttribute('data-dshm-layer', '1')
      layer.setAttribute('aria-hidden', 'true')
      ;(doc.body || doc.documentElement).appendChild(layer)
      return layer
    }

    // First-flight warm-up: paint a real bubble clone + shadow inside the same
    // anchor wrapper and WAAPI animation shape used by a real flight for two
    // frames while idle. That warms compositor layer allocation, shadow blur
    // rasterisation and keyframe-effect setup together, so the very first send
    // does not pay a one-time jank tax.
    var warmFlightToken = 0
    var warmFlightAt = -1e9
    var warmFlightRuns = 0
    function warmFlightPipeline() {
      if (!motionActive() || active || preparing) return
      if (warmFlightRuns >= 2) return
      var now = nowMs()
      if (now - warmFlightAt < 700) return
      warmFlightAt = now
      warmFlightRuns += 1
      var token = ++warmFlightToken
      var warmShadow = null
      var warmClone = null
      var warmAnchorEl = null
      var warmAnims = []
      try {
        var layerEl = ensureLayer()
        ensureScrollGlide()
        var host = null
        var rect = null
        var bubbles = doc.querySelectorAll('[data-message-bubble]')
        for (var i = bubbles.length - 1; i >= 0; i--) {
          var b = bubbles[i]
          if (b.closest && b.closest('.dshm-layer')) continue
          var r = b.getBoundingClientRect()
          if (r.width >= 8 && r.height >= 8 && r.top >= 0 && r.bottom <= (win.innerHeight || 100000)) {
            host = b
            rect = { left: r.left, top: r.top, width: r.width, height: r.height }
            break
          }
        }
        if (!host) {
          host = doc.createElement('div')
          host.textContent = '纸间动效'
          host.style.cssText = 'width:220px;height:44px;padding:10px 16px;border-radius:16px;background:#f0f0ef;color:#0b0b0b;font:14px/22px sans-serif;box-sizing:border-box;'
          rect = { left: Math.max(8, (win.innerWidth || 320) - 280), top: 12, width: 220, height: 44 }
        } else {
        }
        warmClone = buildClone(host, rect)
        warmClone.removeAttribute('data-dshm-flight')
        warmClone.style.opacity = '0.002'
        warmShadow = buildFlightShadow(host, rect)
        warmShadow.style.opacity = '0.002'
        var warmAnchor = doc.createElement('div')
        warmAnchor.className = 'dshm-flight-anchor'
        warmAnchor.setAttribute('aria-hidden', 'true')
        warmAnchor.style.position = 'fixed'
        warmAnchor.style.left = rect.left + 'px'
        warmAnchor.style.top = rect.top + 'px'
        warmAnchor.style.width = rect.width + 'px'
        warmAnchor.style.height = rect.height + 'px'
        warmAnchor.style.pointerEvents = 'none'
        warmAnchor.style.willChange = 'transform'
        ;[warmClone, warmShadow].forEach(function (child) {
          child.style.position = 'absolute'
          child.style.left = '0'
          child.style.top = '0'
          child.style.width = '100%'
          child.style.height = '100%'
          child.style.maxWidth = 'none'
          child.style.minWidth = '0'
          child.style.margin = '0'
        })
        warmAnchor.appendChild(warmShadow)
        warmAnchor.appendChild(warmClone)
        layerEl.appendChild(warmAnchor)
        warmAnchorEl = warmAnchor
        // Build a representative compositor keyframe list (same density as a
        // real flight) and start two real WAAPI animations at 0.2% opacity.
        var warmFrames = []
        var warmCount = Math.max(64, Math.ceil(intensityConfig().maxMs / 4))
        for (var wf = 0; wf < warmCount; wf++) {
          var wp = wf / Math.max(1, warmCount - 1)
          var wy = (0.01 + wp * 0.02).toFixed(3)
          warmFrames.push({
            offset: wp,
            transform: 'translate3d(0.01px,' + wy + 'px,0) scale(1.0002,1.0002)',
            opacity: '0.002',
          })
        }
        if (typeof warmClone.animate === 'function') {
          warmAnims.push(warmClone.animate(warmFrames, { duration: 160, fill: 'both', easing: 'linear' }))
        }
        if (typeof warmShadow.animate === 'function') {
          warmAnims.push(warmShadow.animate(warmFrames, { duration: 160, fill: 'both', easing: 'linear' }))
        }
        // Force one real style/layout/paint pass while idle.
        void layerEl.offsetWidth
        win.requestAnimationFrame(function () {
          if (token !== warmFlightToken || active) return
          win.requestAnimationFrame(function () {
            if (token !== warmFlightToken) return
            for (var wa = 0; wa < warmAnims.length; wa++) {
              try { warmAnims[wa].cancel() } catch (_) { /* noop */ }
            }
            warmAnims.length = 0
            try { if (warmAnchorEl) warmAnchorEl.remove() } catch (_) { /* noop */ }
            warmAnchorEl = null
            warmClone = null
            warmShadow = null
          })
        })
      } catch (_) {
        for (var ca = 0; ca < warmAnims.length; ca++) {
          try { warmAnims[ca].cancel() } catch (_) { /* noop */ }
        }
        try { if (warmAnchorEl) warmAnchorEl.remove() } catch (_) { /* noop */ }
        try { if (warmShadow) warmShadow.remove() } catch (_) { /* noop */ }
        try { if (warmClone) warmClone.remove() } catch (_) { /* noop */ }
      }
    }

    // --- tail-follow easing ------------------------------------------------
    // DSH's auto-follow jumps scrollTop in single frames whenever the turn
    // column grows (new user row, agent execution rows, streamed answer).
    // During a send we briefly reinterpret those programmatic jumps as eased
    // glides. DSH's own smooth scrolls and fold animations are left untouched.

    function nowMs() {
      try {
        if (win.performance && typeof win.performance.now === 'function') return win.performance.now()
      } catch (_) { /* noop */ }
      return Date.now()
    }

    function findConversationScroller(node) {
      try {
        if (node && node.closest) {
          var own = node.closest('[data-conversation-scroll]')
          if (own) return own
        }
        var scrollers = doc.querySelectorAll('[data-conversation-scroll]')
        var fallback = null
        for (var i = 0; i < scrollers.length; i++) {
          var candidate = scrollers[i]
          if (!candidate.isConnected) continue
          var rect = candidate.getBoundingClientRect()
          if (rect.width < 40 || rect.height < 80) continue
          if (!fallback) fallback = candidate
          if (candidate.querySelector('[data-chat-flow-kind]')) return candidate
        }
        return fallback
      } catch (_) {
        return null
      }
    }

    function disarmScrollGlide() {
      if (!scrollGlide) return
      var state = scrollGlide
      scrollGlide = null
      state.disposed = true
      if (state.raf) {
        try { win.cancelAnimationFrame(state.raf) } catch (_) { /* noop */ }
        state.raf = 0
      }
      if (state.ro) {
        try { state.ro.disconnect() } catch (_) { /* noop */ }
        state.ro = null
      }
      if (state.wrapped && state.scroller) {
        try { state.scroller.scrollTo = state.origScrollTo } catch (_) { /* noop */ }
      }
      if (state.patched && state.scroller) {
        try { delete state.scroller.scrollTop } catch (_) { /* noop */ }
      }
    }

    function observeScrollColumn(state, node) {
      if (!state || !state.ro || !node) return
      try {
        var column = node.closest ? node.closest('[data-chat-flow]') : node
        if (!column || state.observed.indexOf(column) >= 0) return
        state.observed.push(column)
        state.ro.observe(column)
      } catch (_) { /* noop */ }
    }

    function scrollRawTop(state) {
      try {
        if (state.protoGet) return state.protoGet.call(state.scroller)
        return state.scroller.scrollTop
      } catch (_) {
        return state.lastTop || 0
      }
    }

    function scrollRawSet(state, value) {
      try {
        if (state.protoSet) state.protoSet.call(state.scroller, value)
        else state.scroller.scrollTop = value
      } catch (_) { /* noop */ }
    }

    function scrollGlideBusy(state) {
      if (!motionActive()) return true
      var now = nowMs()
      if (now < state.nativeSmoothUntil) return true
      var scroller = state.scroller
      try {
        // DSH disables scroll anchoring while its own fold choreography runs,
        // and marks individual closing/revealing rows with a data-chat-motion
        // value. The column itself carries an empty data-chat-motion attribute
        // for the whole running turn as a CSS opt-in scope — that is not an
        // active fold and must not disable tail smoothing.
        if (scroller.style && scroller.style.overflowAnchor === 'none') return true
        for (var i = 0; i < state.observed.length; i++) {
          var col = state.observed[i]
          if (col && col.isConnected && col.hasAttribute('data-input-fold')) return true
        }
        // The full-document fold scan is expensive (this runs on every glide
        // frame and every DSH scrollTop write). Only run it during a short
        // window after fold-related attributes are observed, throttled to
        // ~12 scans/s; the column checks above stay immediate.
        if (now < (state.foldCheckUntil || 0)) {
          if (!state.lastFoldScanAt || now - state.lastFoldScanAt >= 80) {
            state.lastFoldScanAt = now
            state.foldActive = !!scroller.querySelector('[data-input-fold], [data-chat-motion="collapse"], [data-chat-motion="reveal"]')
          }
          if (state.foldActive) return true
        } else if (state.foldActive) {
          state.foldActive = false
        }
      } catch (_) { /* noop */ }
      return false
    }

    function scheduleScrollTick(state) {
      if (!state || state.disposed || state.raf) return
      state.raf = win.requestAnimationFrame(function () {
        if (!state || state.disposed) return
        state.raf = 0
        tickScrollGlide(state)
      })
    }

    function releaseVirtualTop(state) {
      state.virtualTop = null
      state.virtualHold = false
    }

    function flashVirtualTop(state, target, hold) {
      // Answer DSH's synchronous read-back with the target it just wrote. During
      // a running turn's tail follow we also hold this value for the duration of
      // the eased glide: DSH's reader decides that the user scrolled away when
      // its sampled scrollTop trails the live floor by more than 25px, and then
      // stops auto-following mid-answer (freezing the response start at the
      // top of the viewport). Exposing the floor to DSH keeps its own
      // following-tail state intact while the real pixels still ease.
      state.virtualTop = target
      if (hold) {
        state.virtualHold = true
        return
      }
      if (state.virtualHold) return
      if (!state.virtualPending) {
        state.virtualPending = true
        Promise.resolve().then(function () {
          state.virtualPending = false
          if (!state.virtualHold) state.virtualTop = null
        })
      }
    }

    function shouldMaskTailFollow(state, target, maxTop) {
      if (!turnFocus.armed || turnFocus.doneForRun || turnFocus.userDetached) return false
      if (state.glide && state.glide.focus) return false
      return maxTop > 0 && Math.abs(target - maxTop) <= 1
    }

    function beginScrollGlide(state, from, to, now, omega, hold, virtualValue) {
      var maxTop = Math.max(0, state.scroller.scrollHeight - state.scroller.clientHeight)
      var target = clamp(to, 0, maxTop)
      if (Math.abs(target - from) < 0.25) {
        state.glide = null
        if (hold) flashVirtualTop(state, virtualValue == null ? target : virtualValue, true)
        else releaseVirtualTop(state)
        return false
      }
      state.glide = {
        from: from,
        to: target,
        vel: 0,
        startedAt: now,
        lastAt: now,
        omega: omega || SCROLL_SPRING_OMEGA,
        focus: false,
        hold: !!hold,
      }
      state.lastRawMoveAt = -1e9
      // Treat the measured start pixel as the new baseline. Without this, a
      // reader scroll that bypassed the setter (native wheel) followed by a
      // programmatic follow/navigation write makes the first tick look like a
      // browser-anchoring bypass and wrongly glides back to the stale lastTop.
      state.lastTop = from
      flashVirtualTop(state, virtualValue == null ? target : virtualValue, !!hold)
      scheduleScrollTick(state)
      return true
    }

    // Returns true when the write was absorbed into the eased follow spring.
    function interceptScrollTop(state, value) {
      var numeric = Number(value)
      if (!isFinite(numeric)) return false
      if (state.disposed) return false
      var now = nowMs()
      var actual = scrollRawTop(state)
      // Conversation switch: let DSH restore the new transcript's scroll
      // position natively instead of easing a full-page travel. Smooth follow
      // resumes on its own once the switch window has passed.
      if (now < turnFocus.suppressAutoUntil) {
        state.glide = null
        releaseVirtualTop(state)
        var nativeMax = Math.max(0, state.scroller.scrollHeight - state.scroller.clientHeight)
        state.lastTop = clamp(numeric, 0, nativeMax)
        state.lastRawMoveAt = -1e9
        state.lastUserAt = now
        return false
      }
      if (state.userPointer || scrollGlideBusy(state)) {
        state.glide = null
        releaseVirtualTop(state)
        return false
      }
      var maxTop = Math.max(0, state.scroller.scrollHeight - state.scroller.clientHeight)
      var target = clamp(numeric, 0, maxTop)
      var tailWrite = maxTop > 0 && Math.abs(target - maxTop) <= 1
      // An explicit turn-rail click on the newest turn can clamp to the live
      // floor. Allow that navigation write through instead of mistaking it for
      // stray auto-follow and swallowing it in the detached guard below. If it
      // lands at the floor, resume bottom-follow for this turn just like the
      // back-to-bottom button (and skip the completion jump).
      if (turnFocus.turnNavUntil && now <= turnFocus.turnNavUntil) {
        turnFocus.turnNavUntil = 0
        if (tailWrite) {
          turnFocus.userDetached = false
          turnFocus.lockTailUntil = 0
          turnFocus.focusUntil = 0
          turnFocus.focusing = false
          if (turnFocus.running || isTurnRunning()) {
            turnFocus.pinDisabled = true
          } else {
            turnFocus.pinDisabled = false
            turnFocus.doneForRun = true
          }
        }
      }
      // The reader has taken over this turn (wheel / touch / scrollbar / keys).
      // Swallow DSH's trailing auto-follow writes instead of letting them pull
      // the viewport back to the bottom after the reader scrolled away.
      if (tailWrite && turnFocus.armed && turnFocus.userDetached) {
        if (isTurnRunning() && !turnFocus.running) {
          // A newer turn has already started; allow its own follow cycle.
          turnFocus.userDetached = false
        } else {
          if (state.glide) {
            state.glide = null
            state.lastTop = scrollRawTop(state)
          }
          releaseVirtualTop(state)
          flashVirtualTop(state, target)
          return true
        }
      }
      // Running thinking/process phase: DSH rewrites the floor on every new
      // line. Smoothing each write turns one native jump into dozens of
      // scrollTop writes per second, and every write runs DSH's own onScroll /
      // layout work. On displays where that drops frames, match native DSH
      // here: land immediately. One-shot polish (answer reading-line glide,
      // idle following, user-initiated back-to-bottom) still runs below.
      if (tailWrite && !turnFocus.userDetached && !turnFocus.doneForRun && !streamPin.active &&
          !(state.glide && state.glide.stream) &&
          (turnFocus.running || isTurnRunning())) {
        if (state.glide) {
          state.glide = null
          releaseVirtualTop(state)
        }
        state.lastTop = target
        state.lastRawMoveAt = -1e9
        return false
      }
      // A goal-driven continuation (or a very fast user send) can write its
      // first tail-follow before the MutationObserver reports the Stop button.
      // Do not let the previous turn's completion lock swallow that write:
      // promote straight into a fresh running round synchronously.
      if (tailWrite && turnFocus.doneForRun && !turnFocus.userDetached) {
        var completedTurn = turnFocus.lastResult ? Number(turnFocus.lastResult.answerTurn) : NaN
        var maxTurn = latestChatTurn(state.scroller)
        var newerTurnInDom = isFinite(completedTurn) && maxTurn != null && maxTurn > completedTurn
        if (isTurnRunning() || newerTurnInDom) {
          resetTurnRound()
          turnFocus.running = true
          turnFocus.armed = true
          turnFocus.sawRunning = true
          turnFocus.doneForRun = false
          turnFocus.userDetached = false
          turnFocus.attempts = 0
          turnFocus.focusing = false
          turnFocus.focusUntil = 0
          turnFocus.lockTailUntil = 0
          turnFocus.lastActivityAt = now
        }
      }
      // While a turn is running, DSH's tail-follow write is re-interpreted as a
      // request to keep the streaming answer's top on the reading line. The
      // virtual getter still reports the bottom to DSH so its own followingTail
      // state stays intact and subsequent streamed chunks keep arriving here.
      if (tailWrite && turnFocus.armed && !turnFocus.doneForRun && !turnFocus.userDetached &&
          (turnFocus.running || isTurnRunning())) {
        if (pinStreamingAnswer(state, target)) return true
      }
      var hold = shouldMaskTailFollow(state, target, maxTop)
      // Once a completed turn's answer is gliding into its reading position,
      // ignore any stray programmatic "tail follow" write from DSH until the
      // gesture is done. User input already cleared the lock above.
      if (state.glide && state.glide.focus && turnFocus.focusing && now < turnFocus.focusUntil) {
        flashVirtualTop(state, target)
        return true
      }
      // When the streaming pin already landed the answer on the reading line,
      // DSH still believes it is at the bottom for a short safety window. Keep
      // absorbing late tail-follow writes so the finished answer is never
      // yanked back down after completion.
      if (tailWrite && !turnFocus.userDetached && turnFocus.doneForRun &&
          turnFocus.lockTailUntil && now < turnFocus.lockTailUntil) {
        flashVirtualTop(state, target)
        return true
      }
      if (state.glide) {
        if (Math.abs(state.glide.to - target) < 0.05) {
          if (hold) state.glide.hold = true
          flashVirtualTop(state, target, hold || !!state.glide.hold)
          return true
        }
        if (Math.abs(target - actual) < 0.25) {
          state.glide = null
          releaseVirtualTop(state)
          return false
        }
        // A glide is already moving. Move only its destination: keeping the
        // current position and velocity makes retargets C1-continuous, so a
        // new floor never stalls the tail or restarts a fresh ease-out kick.
        state.glide.to = target
        if (hold) state.glide.hold = true
        flashVirtualTop(state, target, hold || !!state.glide.hold)
        scheduleScrollTick(state)
        return true
      }
      if (Math.abs(target - actual) < SCROLL_GLIDE_MIN_PX) {
        state.glide = null
        releaseVirtualTop(state)
        return false
      }
      return beginScrollGlide(state, actual, target, now, undefined, hold)
    }

    function armScrollGlide(scroller) {
      if (!scroller || !scroller.isConnected || !motionActive()) return
      disarmScrollGlide()
      var state = {
        scroller: scroller,
        lastTop: scroller.scrollTop,
        glide: null,
        raf: 0,
        ro: null,
        observed: [],
        nativeSmoothUntil: 0,
        wrapped: false,
        origScrollTo: null,
        patched: false,
        protoGet: null,
        protoSet: null,
        virtualTop: null,
        virtualHold: false,
        virtualPending: false,
        lastUserAt: -1e9,
        lastRawMoveAt: -1e9,
        userPointer: false,
        foldCheckUntil: nowMs() + 400,
        lastFoldScanAt: 0,
        foldActive: false,
        disposed: false,
      }
      // Intercept DSH's programmatic scrollTop writes at the source. Keeping
      // this installed for the lifetime of the conversation is what lets auto-
      // follow stay silky long after the send animation has finished.
      try {
        var proto = win.Element && win.Element.prototype
        var desc = proto ? Object.getOwnPropertyDescriptor(proto, 'scrollTop') : null
        if (desc && typeof desc.get === 'function' && typeof desc.set === 'function') {
          state.protoGet = desc.get
          state.protoSet = desc.set
          Object.defineProperty(scroller, 'scrollTop', {
            configurable: true,
            enumerable: desc.enumerable,
            get: function () {
              return state.virtualTop !== null ? state.virtualTop : desc.get.call(this)
            },
            set: function (value) {
                if (state.disposed) { desc.set.call(this, value); return }
                if (interceptScrollTop(state, value)) return
                desc.set.call(this, value)
                releaseVirtualTop(state)
                state.lastTop = desc.get.call(this)
            },
          })
          state.patched = true
        }
      } catch (_) {
        state.patched = false
        state.protoGet = null
        state.protoSet = null
      }
      // A deliberate native smooth scroll is already the right motion; step
      // aside while it runs so the two animations never fight.
      try {
        var original = scroller.scrollTo
        if (typeof original === 'function') {
          state.origScrollTo = original
          state.wrapped = true
          state.scroller.scrollTo = function () {
            var first = arguments[0]
            var opts = first && typeof first === 'object' ? first : null
            var behavior = opts && opts.behavior
            if (behavior === 'smooth') {
              var smoothTop = opts && typeof opts.top === 'number' ? Number(opts.top) : null
              var smoothMax = Math.max(0, state.scroller.scrollHeight - state.scroller.clientHeight)
              if (smoothTop !== null && turnFocus.armed && turnFocus.userDetached &&
                  Math.abs(clamp(smoothTop, 0, smoothMax) - smoothMax) <= 1) {
                flashVirtualTop(state, smoothMax)
                return
              }
              state.nativeSmoothUntil = nowMs() + 900
              state.glide = null
              releaseVirtualTop(state)
              return original.apply(this, arguments)
            }
            if (state.patched && opts && typeof opts.top === 'number') {
              try {
                this.scrollTop = opts.top
                return
              } catch (_) { /* fall through to native */ }
            }
            return original.apply(this, arguments)
          }
        }
      } catch (_) {
        state.wrapped = false
        state.origScrollTo = null
      }
      // Backup correction for changes that bypass the property (browser
      // anchoring, native scroll methods), plus column discovery.
      try {
            var RO = win.ResizeObserver || global.ResizeObserver
            if (RO) {
              state.ro = new RO(function () {
                if (active) active.rectDirty = true
                refreshStreamPin()
                tickScrollGlide(state)
              })
          state.ro.observe(scroller)
          var cols = scroller.querySelectorAll('[data-chat-flow]')
          for (var i = 0; i < cols.length; i++) {
            state.observed.push(cols[i])
            state.ro.observe(cols[i])
          }
        }
      } catch (_) {
        state.ro = null
      }
      scrollGlide = state
    }

    function ensureScrollGlide(preferred) {
      if (!motionActive()) {
        disarmScrollGlide()
        return null
      }
      var scroller = preferred && preferred.isConnected ? preferred : null
      if (!scroller) {
        if (scrollGlide && scrollGlide.scroller && scrollGlide.scroller.isConnected) {
          try {
            var rect = scrollGlide.scroller.getBoundingClientRect()
            if (rect.width >= 40 && rect.height >= 80) return scrollGlide
          } catch (_) { /* noop */ }
        }
        scroller = findConversationScroller(null)
      }
      if (!scroller) {
        if (scrollGlide) disarmScrollGlide()
        return null
      }
      if (scrollGlide && scrollGlide.scroller === scroller && !scrollGlide.disposed) {
        if (scrollGlide.ro) {
          try {
            var cols = scroller.querySelectorAll('[data-chat-flow]')
            for (var i = 0; i < cols.length; i++) observeScrollColumn(scrollGlide, cols[i])
          } catch (_) { /* noop */ }
        }
        return scrollGlide
      }
      armScrollGlide(scroller)
      return scrollGlide
    }

    function noteUserScrollIntent(event) {
      noteTurnFocusTakeover()
      if (!scrollGlide || scrollGlide.disposed) return
      var now = nowMs()
      scrollGlide.lastUserAt = now
      scrollGlide.lastRawMoveAt = now
      if (event && event.type === 'pointerdown') scrollGlide.userPointer = true
      if (scrollGlide.glide) {
        var raw = scrollRawTop(scrollGlide)
        scrollGlide.glide = null
        releaseVirtualTop(scrollGlide)
        scrollGlide.lastTop = raw
      }
    }

    function clearUserScrollPointer() {
      if (scrollGlide) scrollGlide.userPointer = false
    }

    // --- completed-turn reading position ------------------------------------
    // DSH's native tail follow leaves a finished answer's BOTTOM at the
    // bottom of the viewport. For a long answer that means the reader has to
    // scroll back up to find where it began. Once the turn is truly idle (and
    // DSH's fold choreography has settled) we glide the answer's top edge to a
    // fixed reading line in the visible conversation viewport.
    function cancelTurnFocusTimer() {
      if (turnFocus.timer) {
        try { win.clearTimeout(turnFocus.timer) } catch (_) { /* noop */ }
        turnFocus.timer = 0
      }
    }

    function armTurnFocusFromSend() {
      turnFocus.armed = true
      turnFocus.doneForRun = false
      turnFocus.userDetached = false
      turnFocus.answerDirty = true
      turnFocus.lastPinTurnCheckAt = 0
      turnFocus.attempts = 0
      turnFocus.focusing = false
      turnFocus.focusUntil = 0
      turnFocus.lockTailUntil = 0
      turnFocus.pinDisabled = false
      cancelTurnFocusTimer()
      stopStreamPin(scrollGlide)
      var sendScroller = findConversationScroller(null)
      turnFocus.roundBaseEl = sendScroller ? findAnswerFocusBlock(sendScroller) : null
      // A new send owns the scroll again: any in-flight answer-focus glide
      // turns back into a normal tail follow.
      try {
        if (scrollGlide && scrollGlide.glide && scrollGlide.glide.focus) {
          scrollGlide.glide.focus = false
          scrollGlide.glide.omega = SCROLL_SPRING_OMEGA
        }
      } catch (_) { /* noop */ }
    }

    function noteTurnFocusTakeover() {
      if (turnFocus.focusing || (turnFocus.armed && !turnFocus.doneForRun)) {
        turnFocus.userDetached = true
      }
      stopStreamPin(scrollGlide, true)
      if (scrollGlide) {
        if (scrollGlide.glide) scrollGlide.glide.hold = false
        releaseVirtualTop(scrollGlide)
      }
      turnFocus.focusing = false
      turnFocus.focusUntil = 0
      turnFocus.lockTailUntil = 0
      cancelTurnFocusTimer()
    }

    function latestChatTurn(scroller) {
      var best = null
      try {
        var nodes = scroller.querySelectorAll('[data-chat-turn]')
        for (var i = 0; i < nodes.length; i++) {
          var el = nodes[i]
          if (el.closest && (el.closest('.dshm-layer') || el.closest('[data-turn-process-hidden="true"]'))) continue
          var n = Number(el.getAttribute('data-chat-turn'))
          if (isFinite(n) && (best === null || n > best)) best = n
        }
      } catch (_) { /* noop */ }
      return best
    }

    function findAnswerFocusBlock(scroller) {
      var answers = scroller.querySelectorAll('[data-chat-flow-kind="assistant-step"][data-chat-group-part="response"]')
      var count = answers.length
      if (count === 0) return null
      var candidates = []
      for (var i = 0; i < answers.length; i++) {
        var el = answers[i]
        if (el.closest && el.closest('.dshm-layer')) continue
        if (el.closest && el.closest('[data-turn-process-hidden="true"]')) continue
        var turn = Number(el.getAttribute('data-chat-turn'))
        if (!isFinite(turn)) turn = i
        candidates.push({ el: el, turn: turn, order: i })
      }
      if (candidates.length === 0) return null
      // Latest visible model turn wins; within one turn, the first response
      // block in DOM order is where the answer text visually begins. Sort
      // first and only run getBoundingClientRect() from the newest turn down:
      // checking every historical answer (the old loop did) forced dozens of
      // layout reads on every streaming refresh.
      candidates.sort(function (a, b) {
        if (b.turn !== a.turn) return b.turn - a.turn
        return a.order - b.order
      })
      for (var c = 0; c < candidates.length; c++) {
        var rect = candidates[c].el.getBoundingClientRect()
        if (rect.width >= 80 && rect.height >= 8) return candidates[c].el
      }
      return null
    }

    function measureTurnGeometry(scroller, answer, state) {
      var sr = scroller.getBoundingClientRect()
      var answerRect = answer.getBoundingClientRect()
      // The composer is a fixed seat over the bottom of the conversation.
      // The reader's usable viewport ends at that seat, not at scroller.bottom.
      var readableBottom = sr.bottom
      try {
        var seat = doc.querySelector('[data-composer-seat], [data-conversation-region="composer"]')
        if (seat) {
          var cr = seat.getBoundingClientRect()
          if (cr.width > 120 && cr.height > 20 && cr.top > sr.top + 100 && cr.top < sr.bottom) {
            readableBottom = Math.min(readableBottom, cr.top)
          }
        }
      } catch (_) { /* noop */ }
      var readingH = Math.max(160, readableBottom - sr.top)
      var ratio = TURN_FOCUS_MODES[turnFocus.mode]
      if (typeof ratio !== 'number') ratio = 1 / 3
      var rawTop = state ? scrollRawTop(state) : scroller.scrollTop
      var relTop = answerRect.top - sr.top
      var targetTop = rawTop + relTop - readingH * ratio
      var maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight)
      var clamped = clamp(targetTop, 0, maxTop)
      return {
        sr: sr,
        answerRect: answerRect,
        rawTop: rawTop,
        relTop: relTop,
        readingH: readingH,
        ratio: ratio,
        targetTop: targetTop,
        maxTop: maxTop,
        clamped: clamped,
      }
    }

    function wakeDshReader(state) {
      if (!state || !state.scroller) return
      try {
        var Ev = win.Event || global.Event
        if (Ev) state.scroller.dispatchEvent(new Ev('scroll'))
      } catch (_) { /* noop */ }
    }

    function stopStreamPin(state, notifyDsh) {
      var was = streamPin.active || !!streamPin.answer || !!streamPin.target
      var held = !!(state && state.virtualHold)
      streamPin.active = false
      streamPin.answer = null
      streamPin.turn = null
      streamPin.target = null
      if (!state) return
      var hadStreamGlide = !!(state.glide && state.glide.stream)
      if (hadStreamGlide) {
        state.glide = null
        state.lastTop = scrollRawTop(state)
        state.virtualTop = null
        state.virtualHold = false
      } else if (was && state.virtualHold) {
        releaseVirtualTop(state)
      } else if (was) {
        releaseVirtualTop(state)
      }
      if (notifyDsh && held) wakeDshReader(state)
    }

    function resetTurnRound() {
      cancelTurnFocusTimer()
      stopStreamPin(scrollGlide)
      var scroller = findConversationScroller(null)
      turnFocus.roundBaseEl = scroller ? findAnswerFocusBlock(scroller) : null
      turnFocus.answerDirty = true
      turnFocus.lastPinTurnCheckAt = 0
      turnFocus.lockTailUntil = 0
      turnFocus.pinDisabled = false
    }

    function pinStreamingAnswer(state, tailValue, knownAnswer) {
      if (!state || !state.scroller || !state.scroller.isConnected) return false
      if (!turnFocus.armed || turnFocus.doneForRun || turnFocus.userDetached) return false
      if (turnFocus.pinDisabled) return false
      if (nowMs() < turnFocus.suppressAutoUntil) return false
      if (state.userPointer || scrollGlideBusy(state)) return false
      var scroller = state.scroller
      var answer = knownAnswer || null
      if (!answer) {
        answer = findAnswerFocusBlock(scroller)
        turnFocus.answerDirty = false
      }
      if (!answer) {
        if (streamPin.active) stopStreamPin(state)
        return false
      }
      var answerTurn = answer.getAttribute('data-chat-turn')

      // A goal-driven next round may start while the previous answer was still
      // pinned (running false was not exposed as a separate frame). As soon as
      // a newer turn's process rows appear, yield the old pin so the user sees
      // the new round's progress; the new answer gets pinned when it mounts.
      if (streamPin.active && streamPin.answer && streamPin.answer !== answer) {
        streamPin.answer = answer
        streamPin.turn = answerTurn
      } else if (streamPin.active && streamPin.answer === answer) {
        var turnNow = nowMs()
        if (turnNow - (turnFocus.lastPinTurnCheckAt || 0) >= 300) {
          turnFocus.lastPinTurnCheckAt = turnNow
          var currentTurn = latestChatTurn(scroller)
          var pinnedTurn = Number(streamPin.turn)
          if (currentTurn != null && isFinite(pinnedTurn) && currentTurn > pinnedTurn) {
            var oldAnswer = streamPin.answer
            var oldTurn = streamPin.turn
            stopStreamPin(state)
            turnFocus.roundBaseEl = oldAnswer
            turnFocus.roundBaseTurn = oldTurn
            return false
          }
        }
      }

      if (turnFocus.roundBaseEl && answer === turnFocus.roundBaseEl) return false
      var geo = measureTurnGeometry(scroller, answer, state)
      streamPin.active = true
      streamPin.answer = answer
      streamPin.turn = answerTurn
      streamPin.target = geo.clamped

      // DSH keeps reading the intended floor while real pixels ease to the
      // answer's reading line. That keeps followingTail stable and makes every
      // content commit re-enter this function for the latest geometry.
      var virtualValue = tailValue == null ? geo.maxTop : tailValue
      var actual = scrollRawTop(state)
      var now = nowMs()
      if (state.glide && state.glide.stream) {
        state.glide.to = geo.clamped
        state.glide.hold = true
        flashVirtualTop(state, virtualValue, true)
        scheduleScrollTick(state)
        return true
      }
      state.glide = null
      if (Math.abs(geo.clamped - actual) >= 1.5) {
        var ok = beginScrollGlide(state, actual, geo.clamped, now, SCROLL_ANSWER_OMEGA, true, virtualValue)
        if (ok && state.glide) {
          state.glide.stream = true
          state.glide.hold = true
        } else {
          flashVirtualTop(state, virtualValue, true)
        }
      } else {
        state.lastTop = actual
        flashVirtualTop(state, virtualValue, true)
      }
      return true
    }

    function refreshStreamPin() {
      if (!turnFocus.armed || turnFocus.doneForRun || turnFocus.userDetached) return
      if (turnFocus.pinDisabled) return
      if (nowMs() < turnFocus.suppressAutoUntil) return
      if (!streamPin.active && !turnFocus.running) return
      var state = scrollGlide
      if (!state || state.disposed || !state.scroller || !state.scroller.isConnected) return
      if (state.userPointer || scrollGlideBusy(state)) return
      if (streamPin.active && (!streamPin.answer || !streamPin.answer.isConnected)) {
        stopStreamPin(state)
        return
      }
      var known = null
      if (streamPin.active) {
        if (!turnFocus.answerDirty) known = streamPin.answer
      } else if (!turnFocus.answerDirty && turnFocus.roundBaseEl && turnFocus.roundBaseEl.isConnected) {
        // Process / thinking phase: the baseline answer is still the newest
        // response block. Nothing to measure or pin until a new response row
        // mounts (which marks answerDirty from the mutation observer).
        return
      }
      pinStreamingAnswer(state, null, known)
    }

    function runTurnFocus(reason) {
      if (turnFocus.userDetached || turnFocus.doneForRun) {
        return { applied: false, reason: 'skipped' }
      }
      if (turnFocus.pinDisabled) {
        stopStreamPin(scrollGlide)
        turnFocus.doneForRun = true
        return { applied: false, reason: 'user-bottom' }
      }
      if (!started || disposed || !prefs.enabled) return { applied: false, reason: 'disabled' }
      if (isTurnRunning()) return { applied: false, reason: 'running' }
      var scroller = findConversationScroller(null)
      if (!scroller) return { applied: false, reason: 'no-scroller' }
      var answer = findAnswerFocusBlock(scroller)
      if (!answer) {
        turnFocus.attempts = (turnFocus.attempts || 0) + 1
        return { applied: false, reason: 'no-answer', attempts: turnFocus.attempts }
      }
      var state = ensureScrollGlide(scroller)
      var geo = measureTurnGeometry(scroller, answer, state)
      var sr = geo.sr
      var answerRect = geo.answerRect
      var readingH = geo.readingH
      var ratio = geo.ratio
      var rawTop = geo.rawTop
      var clamped = geo.clamped
      var maxTop = geo.maxTop
      var info = {
        reason: reason,
        mode: turnFocus.mode,
        ratio: Math.round(ratio * 1000) / 1000,
        answerTurn: answer.getAttribute('data-chat-turn') || '',
        answerTopBefore: Math.round(answerRect.top * 10) / 10,
        answerTopAfterTarget: Math.round((sr.top + readingH * ratio) * 10) / 10,
        readingH: Math.round(readingH * 10) / 10,
        rawTopBefore: Math.round(rawTop * 10) / 10,
        targetTop: Math.round(clamped * 10) / 10,
        maxTop: Math.round(maxTop * 10) / 10,
        text: String(answer.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 48),
      }
      var reduced = systemReducedMotion(win)
      if (!state || reduced) {
        stopStreamPin(state, true)
        if (state) state.glide = null
        try { scroller.scrollTop = clamped } catch (_) { /* noop */ }
        if (state) {
          state.lastTop = clamped
        }
        turnFocus.focusing = false
        turnFocus.doneForRun = true
        turnFocus.lockTailUntil = nowMs() + 3500
        turnFocus.lastResult = Object.assign({ applied: true, instant: true }, info)
        return turnFocus.lastResult
      }
      if (Math.abs(clamped - rawTop) < 4) {
        stopStreamPin(state, true)
        state.glide = null
        releaseVirtualTop(state)
        turnFocus.focusing = false
        turnFocus.doneForRun = true
        turnFocus.lockTailUntil = nowMs() + 3500
        turnFocus.lastResult = Object.assign({}, info, { applied: false, reason: 'already-there' })
        return turnFocus.lastResult
      }
      // A DSH tail-follow glide may still be settling at the bottom. Take over
      // from the actual current pixel with a fresh softer spring so the long
      // upward journey accelerates cleanly and never overshoots its target.
      try {
        stopStreamPin(state, true)
        state.glide = null
        releaseVirtualTop(state)
        var actualNow = scrollRawTop(state)
        var ok = beginScrollGlide(state, actualNow, clamped, nowMs(), SCROLL_ANSWER_OMEGA)
        if (ok && state.glide) {
          state.glide.focus = true
          state.glide.focusTarget = clamped
        }
      } catch (_) { /* noop */ }
      turnFocus.focusing = true
      turnFocus.focusUntil = nowMs() + 1800
      turnFocus.lockTailUntil = nowMs() + 3500
      turnFocus.doneForRun = true
      turnFocus.lastResult = Object.assign({ applied: true, instant: false }, info)
      return turnFocus.lastResult
    }

    function checkTurnFocusSettle() {
      turnFocus.timer = 0
      if (!started || disposed || !prefs.enabled) return
      if (!turnFocus.armed || turnFocus.userDetached || turnFocus.doneForRun) return
      if (isTurnRunning()) {
        turnFocus.running = true
        turnFocus.sawRunning = true
        turnFocus.lastActivityAt = nowMs()
        return
      }
      var now = nowMs()
      var quiet = now - (turnFocus.lastActivityAt || 0)
      if (quiet < TURN_FOCUS_QUIET_MS) {
        turnFocus.timer = win.setTimeout(checkTurnFocusSettle, Math.min(120, TURN_FOCUS_QUIET_MS - quiet + 20))
        return
      }
      var state = scrollGlide
      if (state && state.scroller && state.scroller.isConnected && scrollGlideBusy(state)) {
        turnFocus.timer = win.setTimeout(checkTurnFocusSettle, 90)
        return
      }
      var result = runTurnFocus('turn-complete')
      if (result.reason === 'no-answer' && result.attempts < 6) {
        turnFocus.timer = win.setTimeout(checkTurnFocusSettle, 140)
      } else if (result.reason === 'no-answer') {
        turnFocus.doneForRun = true
        stopStreamPin(scrollGlide)
      }
    }

    function pumpTurnFocus(changed, urgent) {
      if (!started || disposed || !prefs.enabled) return
      var now = nowMs()
      if (changed) turnFocus.lastActivityAt = now
      // While a turn is already running, transcript-only mutations arrive at
      // token / thinking-line frequency. Polling the Stop button and refreshing
      // pin geometry at that rate is wasted work; composer changes (Stop <->
      // send swap) are marked urgent and still processed immediately.
      if (turnFocus.running && !turnFocus.doneForRun && !urgent) {
        if (now - (turnFocus.lastPumpAt || 0) < 100) return
      }
      turnFocus.lastPumpAt = now
      var running = isTurnRunning()
      if (running) {
        if (!turnFocus.running || turnFocus.doneForRun) {
          // A new user turn, or a goal-driven continuation round whose brief
          // idle frame was coalesced into the previous completion. In both
          // cases the newest existing answer becomes the baseline and the next
          // response block gets pinned to the reading line when it streams.
          resetTurnRound()
          turnFocus.running = true
          turnFocus.armed = true
          turnFocus.sawRunning = true
          turnFocus.doneForRun = false
          turnFocus.userDetached = false
          turnFocus.attempts = 0
          turnFocus.focusing = false
          turnFocus.focusUntil = 0
          turnFocus.lockTailUntil = 0
          cancelTurnFocusTimer()
          try {
            if (scrollGlide && scrollGlide.glide && scrollGlide.glide.focus) {
              scrollGlide.glide.focus = false
              scrollGlide.glide.omega = SCROLL_SPRING_OMEGA
            }
          } catch (_) { /* noop */ }
        }
        if (turnFocus.armed) turnFocus.lastActivityAt = now
        refreshStreamPin()
        return
      }
      if (turnFocus.running) {
        // Real DSH exposes Stop as an <svg><rect> with aria-label; when it
        // swaps back to the arrow (or the data-sending marker disappears) the
        // model turn has finished.
        turnFocus.running = false
        turnFocus.idleAt = now
        turnFocus.lastActivityAt = now
        if (turnFocus.armed && !turnFocus.doneForRun && !turnFocus.userDetached) {
          cancelTurnFocusTimer()
          turnFocus.timer = win.setTimeout(checkTurnFocusSettle, 110)
        }
        return
      }
      if (turnFocus.armed && !turnFocus.doneForRun && !turnFocus.userDetached && changed) {
        // Fallback for very fast turns whose running state was never seen
        // between two React commits: wait for the DOM to go quiet, then focus.
        cancelTurnFocusTimer()
        turnFocus.timer = win.setTimeout(checkTurnFocusSettle, 300)
      }
    }

    function tickScrollGlide(state) {
      if (!state || state !== scrollGlide || state.disposed) return
      var scroller = state.scroller
      if (!scroller || !scroller.isConnected) {
        disarmScrollGlide()
        return
      }
      var now = nowMs()
      // Tail-follow during a running turn can retarget continuously as process
      // lines / tokens arrive. Paint that smoothing at ~30fps: every written
      // scrollTop fires DSH's own scroll listeners and layout reads, so halving
      // those writes leaves the main thread free for React to keep 60fps.
      if (state.glide && state.glide.hold && !state.glide.focus && !state.glide.stream &&
          now - (state.glide.lastPaintAt || 0) < 28 &&
          (turnFocus.running || isTurnRunning())) {
        scheduleScrollTick(state)
        return
      }
      var actual = scrollRawTop(state)
      if (scrollGlideBusy(state)) {
        // Native smooth scroll / DSH fold choreography is already in charge.
        if (state.glide && state.glide.focus) turnFocus.focusing = false
        state.glide = null
        releaseVirtualTop(state)
        state.lastTop = actual
        return
      }
      if (state.glide) {
        var glide = state.glide
        if (Math.abs(actual - state.lastTop) > SCROLL_GLIDE_TOLERANCE) {
          // A write bypassed the instance property (e.g. browser anchoring).
          if (state.userPointer || now - state.lastUserAt < 520) {
            if (glide.focus) turnFocus.focusing = false
            state.glide = null
            releaseVirtualTop(state)
            state.lastTop = actual
            return
          }
          if (Math.abs(actual - state.lastTop) >= SCROLL_GLIDE_MIN_PX) {
            if (glide.focus) turnFocus.focusing = false
            var bypassMax = Math.max(0, state.scroller.scrollHeight - state.scroller.clientHeight)
            var bypassHold = shouldMaskTailFollow(state, actual, bypassMax)
            beginScrollGlide(state, state.lastTop, actual, now, undefined, bypassHold)
            scrollRawSet(state, state.lastTop)
            state.lastTop = scrollRawTop(state)
            return
          }
          state.lastTop = actual
        } else {
          glide.lastPaintAt = now
          // Exact critically-damped spring integration over a frame-clamped
          // dt. Retargeting only changes glide.to, so both position and
          // velocity stay continuous across DSH floor updates.
          var dt = now - glide.lastAt
          if (dt < 0) dt = 0
          if (dt > 34) dt = 34
          glide.lastAt = now
          // Chromium rounds fractional scrollTop writes to device pixels, so
          // the last couple of pixels can read back as the same integer and
          // stall the spring. Once it is within 2.5px and nearly at rest,
          // commit the exact target instead of leaving a sub-pixel residual.
          var settleSlack = glide.focus || glide.stream ? 4.5 : 2.5
          if (Math.abs(glide.to - actual) <= settleSlack && Math.abs(glide.vel) < 120) {
            scrollRawSet(state, glide.to)
            state.lastTop = glide.to
            if (glide.focus) turnFocus.focusing = false
            state.glide = null
            if (!(glide.stream && streamPin.active)) releaseVirtualTop(state)
            state.lastRawMoveAt = -1e9
            return
          }
          var omega = glide.omega || SCROLL_SPRING_OMEGA
          var sec = dt / 1000
          var x = actual - glide.to
          var v = glide.vel
          var decay = Math.exp(-omega * sec)
          var momentum = v + omega * x
          var nextX = (x + momentum * sec) * decay
          var nextV = (v - omega * momentum * sec) * decay
          var next = glide.to + nextX
          // A reversed target can carry momentum across the destination;
          // clamp at the target instead of visibly bouncing past it.
          if ((x < 0 && next > glide.to) || (x > 0 && next < glide.to)) {
            next = glide.to
            nextV = 0
          }
          if (Math.abs(next - glide.to) < 0.2 && Math.abs(nextV) < 10) {
            scrollRawSet(state, glide.to)
            state.lastTop = glide.to
            if (glide.focus) turnFocus.focusing = false
            state.glide = null
            if (!(glide.stream && streamPin.active)) releaseVirtualTop(state)
            state.lastRawMoveAt = -1e9
            return
          }
          scrollRawSet(state, next)
          glide.vel = nextV
          state.lastTop = next
        }
        scheduleScrollTick(state)
        return
      }
      // Idle: catch abrupt raw changes that did not come through the patched
      // setter. Gradual native scrolling and user gestures pass straight
      // through and simply update the baseline.
      var delta = actual - state.lastTop
      if (Math.abs(delta) > SCROLL_GLIDE_TOLERANCE) {
        var grace = state.userPointer || (now - state.lastUserAt) < 560
        var continuous = (now - state.lastRawMoveAt) < 48
        if (Math.abs(delta) >= SCROLL_GLIDE_MIN_PX && !grace && !continuous) {
          var fromTop = state.lastTop
          var idleMax = Math.max(0, state.scroller.scrollHeight - state.scroller.clientHeight)
          var idleHold = shouldMaskTailFollow(state, actual, idleMax)
          if (beginScrollGlide(state, fromTop, actual, now, undefined, idleHold)) {
            scrollRawSet(state, fromTop)
            state.lastTop = scrollRawTop(state)
            return
          }
        }
        state.lastTop = actual
        state.lastRawMoveAt = now
      } else if (Math.abs(actual - state.lastTop) > 0.05) {
        state.lastTop = actual
        state.lastRawMoveAt = now
      } else if (state.virtualTop !== null && !state.virtualPending && !state.virtualHold) {
        state.virtualTop = null
      }
    }

    // --- send button detection ----------------------------------------------

    // DSH's real primary composer button swaps an inline arrow path for a
    // rounded <rect> stop glyph. In production it does NOT add data-sending;
    // the square glyph (and aria-label "停止生成") is the reliable state.
    function isStopControl(button) {
      if (!button || !button.querySelector) return false
      if (button.hasAttribute('data-sending')) return true
      try {
        if (button.querySelector('svg[viewBox="0 0 16 16"] rect')) return true
        var label = String(button.getAttribute('aria-label') || '')
        if (/停止生成|停止回答|stop generating/i.test(label) && !button.querySelector('svg path')) return true
      } catch (_) { /* noop */ }
      return false
    }

    function isTurnRunning() {
      try {
        var marked = doc.querySelectorAll('[data-sending]')
        for (var i = 0; i < marked.length; i++) {
          if (!(marked[i].closest && marked[i].closest('.dshm-layer'))) return true
        }
        var buttons = doc.querySelectorAll('[data-composer-card] button')
        for (var b = 0; b < buttons.length; b++) {
          if (buttons[b].closest && buttons[b].closest('.dshm-layer')) continue
          if (isStopControl(buttons[b])) return true
        }
      } catch (_) { /* noop */ }
      return false
    }

    function isSendButton(button) {
      if (!button || button.disabled) return false
      // While a turn runs the same primary slot is the Stop button. Pressing
      // Stop is a cancellation intent, never a send intent.
      if (isStopControl(button)) return false
      if (button.hasAttribute('data-dshm-send')) return true
      var path = button.querySelector && button.querySelector('svg path')
      if (!path) return false
      return /^M8\.3125/.test(path.getAttribute('d') || '')
    }

    function markOneSendButton(button) {
      if (!button || (button.closest && button.closest('.dshm-layer'))) return
      var path = button.querySelector && button.querySelector('svg path')
      var hasStopRect = !!(button.querySelector && button.querySelector('svg rect'))
      var isArrow = !!(path && /^M8\.3125/.test(path.getAttribute('d') || ''))
      var sending = isStopControl(button)
      var send = sending || isArrow
      try {
        if (send) button.setAttribute('data-dshm-send', '')
        else button.removeAttribute('data-dshm-send')
        var prev = button.getAttribute('data-dshm-send-state') || ''
        var next = sending ? (hasStopRect ? 'stop' : 'sending') : (isArrow ? 'send' : '')
        if (next) button.setAttribute('data-dshm-send-state', next)
        else button.removeAttribute('data-dshm-send-state')
        // Only animate a real arrow -> stop transition, never initial mount.
        if (next === 'stop' && (prev === 'send' || prev === 'sending')) {
          button.classList.remove('dshm-send-morph')
          void button.offsetWidth
          button.classList.add('dshm-send-morph')
          try { win.clearTimeout(button.__dshmMorphTimer) } catch (_) { /* noop */ }
          button.__dshmMorphTimer = win.setTimeout(function () {
            try { button.classList.remove('dshm-send-morph') } catch (_) { /* noop */ }
          }, 360)
        } else if (next !== 'stop') {
          button.classList.remove('dshm-send-morph')
        }
      } catch (_) { /* noop */ }
    }

    function markSendButtons(root) {
      if (!root) return
      try {
        if (isElement(root)) {
          // React often keeps the primary <button> and swaps only its icon SVG
          // (send arrow <-> spinner <-> stop square). Mark the host button when
          // any descendant of it changes, not just when a button is inserted.
          var hostButton = root.closest ? root.closest('[data-composer-card] button') : null
          if (hostButton) markOneSendButton(hostButton)
          if (root.matches && root.matches('[data-composer-card] button')) markOneSendButton(root)
        }
        var buttons = root.querySelectorAll ? root.querySelectorAll('[data-composer-card] button') : []
        for (var i = 0; i < buttons.length; i++) markOneSendButton(buttons[i])
      } catch (_) { /* noop */ }
    }

    // --- press physics -------------------------------------------------------

    function releasePress(animate) {
      if (!press) return
      var current = press
      press = null
      try { current.el.removeAttribute('data-dshm-press') } catch (_) { /* noop */ }
      if (!animate || !current.el.isConnected || !motionActive()) return
      try {
        current.el.classList.remove('dshm-releasing')
        void current.el.offsetWidth
        current.el.classList.add('dshm-releasing')
        win.setTimeout(function () {
          try { current.el.classList.remove('dshm-releasing') } catch (_) { /* noop */ }
        }, 420)
      } catch (_) { /* noop */ }
    }

    // --- draft capture -------------------------------------------------------

    function findEditor(card) {
      if (!card) return null
      var candidates = card.querySelectorAll(
        '[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"], [role="textbox"]',
      )
      for (var i = 0; i < candidates.length; i++) {
        var node = candidates[i]
        if (isComposerEditor(node)) return node
      }
      return null
    }

    function measureDraftRect(editor) {
      var er = editor.getBoundingClientRect()
      if (!er || er.width < 4 || er.height < 4) return null
      var style = win.getComputedStyle(editor)
      var padL = parseFloat(style.paddingLeft) || 0
      var padR = parseFloat(style.paddingRight) || 0
      var padT = parseFloat(style.paddingTop) || 0
      var padB = parseFloat(style.paddingBottom) || 0
      var innerL = er.left + padL
      var innerT = er.top + padT
      var innerW = Math.max(12, er.width - padL - padR)
      var innerH = Math.max(12, er.height - padT - padB)

      var measured = null
      // DSH's composer is a Lexical contenteditable whose text lives inside a
      // block <p>. Range.getClientRects() on the whole editor (or on that
      // <p>) reports the block's full column width, not the glyphs: centring
      // a clone on it puts the bubble 150-250px to the right of the draft.
      // Measure individual text-node ranges instead; they wrap the actual
      // characters (including spans/inline chips) line by line.
      var rects = []
      try {
        var walker = doc.createTreeWalker(editor, (win.NodeFilter && win.NodeFilter.SHOW_TEXT) || 4)
        var textNode
        while ((textNode = walker.nextNode())) {
          if (!textNode.nodeValue || !/\S/.test(textNode.nodeValue)) continue
          var textRange = doc.createRange()
          textRange.selectNodeContents(textNode)
          var pieces = textRange.getClientRects()
          for (var p = 0; p < pieces.length; p++) {
            if (pieces[p].width > 0.5 && pieces[p].height > 1) rects.push(pieces[p])
          }
        }
      } catch (_) { /* fall back to a whole-editor range below */ }
      if (rects.length === 0) {
        try {
          var range = doc.createRange()
          range.selectNodeContents(editor)
          rects = Array.prototype.slice.call(range.getClientRects())
            .filter(function (rect) { return rect.width > 1 && rect.height > 1 })
        } catch (_) { rects = [] }
      }
      if (rects.length > 0) {
        var left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
        for (var i = 0; i < rects.length; i++) {
          left = Math.min(left, rects[i].left)
          right = Math.max(right, rects[i].right)
          top = Math.min(top, rects[i].top)
          bottom = Math.max(bottom, rects[i].bottom)
        }
        // Ignore a zero-width caret; keep the measured centre when clamping
        // the minimum box size so one-character drafts stay under the caret.
        if (right - left > 0.5 && bottom - top > 4) {
          var boxW = clamp(right - left, 24, Math.min(innerW, 420))
          var boxH = clamp(bottom - top, 22, Math.min(innerH, 84))
          var boxCx = (left + right) / 2
          var boxCy = (top + bottom) / 2
          measured = {
            left: clamp(boxCx - boxW / 2, innerL, Math.max(innerL, innerL + innerW - boxW)),
            top: clamp(boxCy - boxH / 2, innerT, Math.max(innerT, innerT + innerH - boxH)),
            width: boxW,
            height: boxH,
          }
        }
      }

      if (!measured) {
        measured = {
          left: innerL,
          top: innerT,
          width: Math.min(innerW, 300),
          height: Math.min(innerH, 28),
        }
      }
      // A source rect fully outside the viewport cannot be lifted from.
      var vw = win.innerWidth || doc.documentElement.clientWidth || 0
      var vh = win.innerHeight || doc.documentElement.clientHeight || 0
      if (measured.left + measured.width < 0 || measured.left > vw) return null
      if (measured.top + measured.height < 0 || measured.top > vh) return null
      return measured
    }

    function unionRects(rects) {
      if (!rects || rects.length === 0) return null
      var left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
      for (var i = 0; i < rects.length; i++) {
        left = Math.min(left, rects[i].left)
        right = Math.max(right, rects[i].right)
        top = Math.min(top, rects[i].top)
        bottom = Math.max(bottom, rects[i].bottom)
      }
      if (!(right - left > 0.5 && bottom - top > 0.5)) return null
      return { left: left, top: top, width: right - left, height: bottom - top }
    }

    // Composer image thumbnails live in the attachment rail above the text
    // editor (DSH InputBar / ComposerAttachments). They are the visual source
    // for image-only sends and join the draft as the lift-off origin when a
    // caption is present.
    function composerImageRects(card) {
      var out = []
      if (!card || !card.querySelectorAll) return out
      var imgs = card.querySelectorAll('img')
      for (var i = 0; i < imgs.length; i++) {
        var img = imgs[i]
        if (img.closest && img.closest('.dshm-layer')) continue
        var r = img.getBoundingClientRect()
        if (r.width >= 8 && r.height >= 8) {
          out.push({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })
        }
      }
      return out
    }

    function captureFromCard(card, sendButton) {
      if (!motionActive()) return
      var editor = findEditor(card)
      if (!editor) return
      var text = readDraft(editor)
      var mediaRects = composerImageRects(card)
      if (!text && mediaRects.length === 0) return
      var textRect = text ? measureDraftRect(editor) : null
      if (text && !textRect) return
      var rect = textRect || unionRects(mediaRects)
      if (!rect) return
      var fontSize = 0
      try { fontSize = parseFloat(win.getComputedStyle(editor).fontSize) || 0 } catch (_) { fontSize = 0 }
      pending = {
        text: text,
        rect: rect,
        at: Date.now(),
        fontSize: fontSize,
        hasMedia: mediaRects.length > 0,
        mediaCount: mediaRects.length,
        sendBtn: sendButton || card.querySelector('[data-dshm-send]'),
      }
      armTurnFocusFromSend()
      ensureScrollGlide(findConversationScroller(card))
    }

    // --- input listeners -----------------------------------------------------

    function onComposerFocus(event) {
      if (!motionActive() || !isElement(event.target)) return
      try {
        if (event.target.closest && event.target.closest('[data-composer-card]')) {
          win.setTimeout(function () { warmFlightPipeline() }, 30)
        }
      } catch (_) { /* noop */ }
    }

    function returnToBottomControlFrom(node) {
      if (!isElement(node) || !node.closest) return null
      var btn = node.closest('button, [role="button"]')
      if (!btn) return null
      try {
        var cls = String(btn.className || '')
        if (/(^|\s)[A-Za-z0-9_-]+_toBottom(\s|$)/.test(cls)) return btn
        var label = String(btn.getAttribute('aria-label') || '')
        if (/回到底部|back to bottom|最下部へ戻る|volver al fondo|retour en bas|voltar ao final|возврат вниз|zum ende|العودة إلى الأسفل/i.test(label)) return btn
      } catch (_) { /* noop */ }
      return null
    }

    function turnNavigationControlFrom(node) {
      if (!isElement(node) || !node.closest) return null
      var btn = node.closest('button[data-index]')
      if (!btn) return null
      var nav = btn.closest('nav')
      if (!nav) return null
      try {
        var label = String(nav.getAttribute('aria-label') || '')
        if (!label || /轮次导航|turn navigation/i.test(label)) return btn
        if (/跳转到第|Jump to turn|加载并跳转|Load and jump/i.test(String(btn.getAttribute('aria-label') || ''))) return btn
      } catch (_) { /* noop */ }
      return null
    }

    function releaseAutoScrollForUser() {
      cancelTurnFocusTimer()
      if (scrollGlide) {
        if (scrollGlide.glide) {
          scrollGlide.glide = null
          scrollGlide.lastTop = scrollRawTop(scrollGlide)
        }
        stopStreamPin(scrollGlide, false)
        releaseVirtualTop(scrollGlide)
      }
      turnFocus.focusUntil = 0
      turnFocus.lockTailUntil = 0
      turnFocus.focusing = false
      turnFocus.turnNavUntil = 0
    }

    function prepareSessionSwitch() {
      // Switching conversations replaces the transcript; drop every focus /
      // pin / tail glide owned by the old session so the new one opens without
      // a slow glide or stale completion/stream state. The next running
      // session re-arms naturally when its Stop button is observed.
      cancelTurnFocusTimer()
      if (scrollGlide) {
        if (scrollGlide.glide) {
          scrollGlide.glide = null
          scrollGlide.lastTop = scrollRawTop(scrollGlide)
        }
        stopStreamPin(scrollGlide, false)
        releaseVirtualTop(scrollGlide)
      }
      turnFocus.running = false
      turnFocus.armed = false
      turnFocus.sawRunning = false
      turnFocus.doneForRun = false
      turnFocus.userDetached = false
      turnFocus.focusing = false
      turnFocus.focusUntil = 0
      turnFocus.lockTailUntil = 0
      turnFocus.pinDisabled = false
      turnFocus.turnNavUntil = 0
      turnFocus.attempts = 0
      turnFocus.roundBaseEl = null
      turnFocus.lastResult = null
      turnFocus.suppressAutoUntil = nowMs() + 700
    }

    function onDocumentClick(event) {
      if (!isElement(event.target) || !motionActive()) return
      var sessionRow = event.target.closest ? event.target.closest('[data-row-key^="session:"]') : null
      if (sessionRow) {
        var selected = sessionRow.getAttribute('aria-selected') || sessionRow.getAttribute('data-selected')
        if (selected === 'false') prepareSessionSwitch()
      }
      if (turnNavigationControlFrom(event.target)) {
        // Clicking a turn tick is an explicit navigation away from the live
        // tail. Cancel pin/focus ownership for this turn so streamed chunks
        // cannot drag the reader back to the answer's reading line.
        releaseAutoScrollForUser()
        turnFocus.userDetached = true
        // Loaded turn navigation writes scrollTop synchronously inside DSH's
        // click handler; let that one write through even when its clamped
        // target happens to be the live floor.
        turnFocus.turnNavUntil = nowMs() + 500
        return
      }
      if (!returnToBottomControlFrom(event.target)) return
      // An explicit "back to bottom" click overrides wheel detachment and the
      // streaming pin for this turn. Let DSH's followTail() write land, and do
      // not immediately pull the finished answer back to the reading line.
      releaseAutoScrollForUser()
      turnFocus.userDetached = false
      if (turnFocus.running || isTurnRunning()) {
        turnFocus.pinDisabled = true
      } else {
        turnFocus.pinDisabled = false
        turnFocus.doneForRun = true
      }
    }

    function onPointerDown(event) {
      if (!isElement(event.target)) return
      var target = event.target
      if (target.closest && target.closest('.dshm-layer')) return
      if (!motionActive()) return
      if (scrollGlide && target.closest && target.closest('[data-conversation-scroll]') === scrollGlide.scroller) {
        noteUserScrollIntent(event)
      }

      // Any fresh pointer contact interrupts an in-flight delivery.
      cancelFlight()

      if (event.button === 0 || event.pointerType === 'touch') {
        var interactive = target.closest('button, [role="button"]')
        if (interactive && !interactive.disabled && !(interactive.closest && interactive.closest('.dshm-layer'))) {
          releasePress(false)
          try { interactive.classList.remove('dshm-releasing') } catch (_) { /* noop */ }
          press = { el: interactive, id: event.pointerId }
          try { interactive.setAttribute('data-dshm-press', '1') } catch (_) { /* noop */ }
        }
      }

      var card = target.closest && target.closest('[data-composer-card]')
      if (card) {
        var button = target.closest('button')
        if (button && isStopControl(button)) noteTurnFocusTakeover()
        else if (button && isSendButton(button)) captureFromCard(card, button)
      }
    }

    function onPointerUp(event) {
      clearUserScrollPointer()
      if (!press) return
      if (event.type === 'pointercancel' || event.pointerId === press.id) {
        releasePress(event.type === 'pointerup')
      }
    }

    function onKeyDown(event) {
      if (event.key === 'Escape') {
        pending = null
        cancelFlight()
        noteUserScrollIntent()
        return
      }
      if (scrollGlide && scrollGlide.scroller && isElement(event.target)) {
        var navKey = event.key === ' ' || event.key === 'PageUp' || event.key === 'PageDown'
          || event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'Home' || event.key === 'End'
        if (navKey && event.target.closest('[data-conversation-scroll]') === scrollGlide.scroller) {
          noteUserScrollIntent(event)
        }
      }
      if (!isElement(event.target)) return
      var card = event.target.closest ? event.target.closest('[data-composer-card]') : null
      if (!card || !motionActive()) return

      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
        cancelFlight()
        captureFromCard(card, card.querySelector('[data-dshm-send]'))
        return
      }
      // Typing or deleting interrupts a delivery; a bare modifier does not.
      if (active || preparing) {
        var key = event.key
        if ((key && key.length === 1) || key === 'Backspace' || key === 'Delete') cancelFlight()
      }
    }

    function wheelAffectsConversation(event) {
      if (!motionActive()) return false
      var state = scrollGlide
      if (!state || !state.scroller || !state.scroller.isConnected) return false
      var scroller = state.scroller
      var target = event && event.target
      if (!isElement(target)) return false
      if (!scroller.contains(target)) return false
      if (target === scroller) return true
      var dy = Number(event.deltaY) || 0
      var dx = Number(event.deltaX) || 0
      if (dy === 0 && dx === 0) return true
      // A nested scrollable inside the conversation (code block, table, file
      // preview) consumes the gesture first; do not treat it as reader
      // takeover of the conversation scroll.
      var node = target
      while (node && node !== scroller) {
        if (isElement(node)) {
          var style = null
          try { style = win.getComputedStyle(node) } catch (_) { style = null }
          if (style) {
            if (dy !== 0 && /(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1) {
              var maxY = node.scrollHeight - node.clientHeight
              if ((dy < 0 && node.scrollTop > 0.5) || (dy > 0 && node.scrollTop < maxY - 0.5)) return false
            }
            if (dx !== 0 && /(auto|scroll)/.test(style.overflowX) && node.scrollWidth > node.clientWidth + 1) {
              var maxX = node.scrollWidth - node.clientWidth
              if ((dx < 0 && node.scrollLeft > 0.5) || (dx > 0 && node.scrollLeft < maxX - 0.5)) return false
            }
          }
        }
        node = node.parentElement
      }
      return true
    }

    function onWheel(event) {
      if (!wheelAffectsConversation(event)) return
      noteUserScrollIntent(event)
      if (active || preparing) cancelFlight()
      pending = null
    }

    function onResize() {
      if (active || preparing) cancelFlight()
    }

    function onWindowBlur() {
      releasePress(false)
      clearUserScrollPointer()
      if (active || preparing) cancelFlight()
    }

    function onReducedChange() {
      if (systemReducedMotion(win)) {
        pending = null
        cancelFlight()
        disarmScrollGlide()
      } else {
        ensureScrollGlide()
      }
    }

    function onStorage(event) {
      if (!event || event.key !== STORAGE_KEY) return
      prefs = readStoredPrefs(storage)
      applyDomState()
      if (skinApplier) {
        try { skinApplier(prefs.skin) } catch (error) { report(error) }
      }
      if (!motionActive()) {
        pending = null
        cancelFlight()
        disarmScrollGlide()
      } else {
        ensureScrollGlide()
      }
      emitPrefs()
    }

    // --- message row detection ----------------------------------------------

    function getBubble(row) {
      if (!row) return null
      var attachments = null
      try {
        attachments = row.matches && row.matches('[data-message-attachments]')
          ? row
          : (row.querySelector ? row.querySelector('[data-message-attachments]') : null)
      } catch (_) { attachments = null }
      if (attachments) {
        // DSH renders images/files in an attachment rail above the text bubble
        // inside one userStack. That whole stack is the sent message: cloning
        // only the text bubble would leave images behind or, for an image-only
        // message (no data-message-bubble at all), miss the message entirely.
        var stack = attachments.parentElement
        if (stack && stack !== row && !(stack.matches && stack.matches('[data-composer-card], [data-chat-flow-key]'))) {
          return stack
        }
        return attachments.parentElement || attachments
      }
      if (row.matches && row.matches('[data-message-bubble]')) return row
      return row.querySelector ? row.querySelector('[data-message-bubble]') : null
    }

    function targetHasMedia(target) {
      if (!target) return false
      try {
        if (target.matches && target.matches('[data-message-attachments]')) return true
        return !!(target.querySelector && target.querySelector('[data-message-attachments]'))
      } catch (_) { return false }
    }

    function bubbleText(target) {
      if (!target) return ''
      var textBubble = target
      try {
        if (!(target.matches && target.matches('[data-message-bubble]'))) {
          textBubble = target.querySelector ? target.querySelector('[data-message-bubble]') : null
        }
      } catch (_) { textBubble = null }
      // Image-only user messages have an attachment rail and no text bubble.
      return textBubble ? String(textBubble.innerText || textBubble.textContent || '').replace(/\u00a0/g, ' ').trim() : ''
    }

    function rowMatchesToken(row, token) {
      if (!row || !token) return false
      var target = getBubble(row)
      if (!target) return false
      var media = targetHasMedia(target)
      if (token.hasMedia) {
        if (!media) return false
      } else if (media) {
        return false
      }
      var text = bubbleText(target)
      if (token.text) return sameText(text, token.text)
      return !!token.hasMedia && text === ''
    }

    function collectRows(node, out) {
      if (!isElement(node)) return
      if (node.closest && node.closest('.dshm-layer')) return
      var selector = '[data-submission-echo], [data-chat-flow-kind="user"], [data-chat-flow-kind="steering"]'
      function push(element) {
        if (!element || (element.closest && element.closest('.dshm-layer'))) return
        var row = element.closest('[data-chat-flow-key]') || element
        if (out.indexOf(row) < 0) out.push(row)
      }
      try {
        if (node.matches && node.matches(selector)) push(node)
        if (node.querySelectorAll) {
          var nested = node.querySelectorAll(selector)
          for (var i = 0; i < nested.length; i++) push(nested[i])
        }
      } catch (_) { /* noop */ }
    }

    function onMutations(records) {
      var added = []
      var conversationChanged = false
      var attributeSeen = false
      var composerDirty = false
      var composerTouched = false
      var foldSignal = false
      var scroller = scrollGlide && scrollGlide.scroller
      var scrollerLive = !!(scroller && scroller.isConnected)
      for (var r = 0; r < records.length; r++) {
        var record = records[r]
        var target = record.target
        if (target && target.closest && target.closest('.dshm-layer')) continue
        if (active) active.rectDirty = true
        var inComposer = !!(target && target.closest && target.closest('[data-composer-card]'))
        if (record.type === 'attributes') {
          attributeSeen = true
          var attr = record.attributeName
          if (attr === 'data-input-fold' || attr === 'data-chat-motion') foldSignal = true
          // Only touch the send-button marking code when the composer (or a
          // composer card itself) is involved; sidebar / transcript attribute
          // churn used to run querySelectorAll over arbitrary subtrees.
          if (inComposer || (target && target.matches && target.matches('[data-composer-card]'))) {
            composerTouched = true
            markSendButtons(target)
          }
          if (!inComposer && (!scrollerLive || (target && (target === scroller || scroller.contains(target))))) {
            conversationChanged = true
          }
          continue
        }
        if (record.type !== 'childList') continue
        if (inComposer) {
          // Typing / Enter in the composer changes its own subtree only. Mark
          // its send buttons, but never wake turn-focus/scroll state from it.
          if (record.addedNodes) {
            for (var cn = 0; cn < record.addedNodes.length; cn++) {
              var cnode = record.addedNodes[cn]
              if (isElement(cnode) && !(cnode.closest && cnode.closest('.dshm-layer'))) markSendButtons(cnode)
            }
          }
          continue
        }
        var inConversation = !scrollerLive || !target || target === scroller || scroller.contains(target)
        if (!record.addedNodes) {
          if (inConversation) conversationChanged = true
          continue
        }
        for (var n = 0; n < record.addedNodes.length; n++) {
          var node = record.addedNodes[n]
          if (!isElement(node)) continue
          if (node.closest && node.closest('.dshm-layer')) continue
          if (node.matches) {
            if (node.matches('[data-composer-card]')) {
              composerDirty = true
              composerTouched = true
            }
            if (node.matches('[data-chat-motion], [data-input-fold]')) foldSignal = true
            if (inConversation && node.matches('[data-chat-flow-kind="assistant-step"][data-chat-group-part="response"]')) {
              turnFocus.answerDirty = true
            }
          }
          if (inConversation && (pending || active || preparing)) collectRows(node, added)
        }
        if (inConversation) conversationChanged = true
      }
      if (composerDirty) markSendButtons(doc)
      if (foldSignal && scrollGlide) scrollGlide.foldCheckUntil = nowMs() + 1800
      if (added.length > 0) processAddedRows(added)
      if (pending && Date.now() - pending.at > PENDING_TTL) pending = null
      if (motionActive() && (!scrollGlide || !scrollGlide.scroller || !scrollGlide.scroller.isConnected)) {
        ensureScrollGlide()
      }
      if (conversationChanged) pumpTurnFocus(true, composerTouched)
      else if (attributeSeen) pumpTurnFocus(false, composerTouched)
    }

    function processAddedRows(rows) {
      var unique = []
      for (var i = 0; i < rows.length; i++) {
        var row = rows[i]
        if (row && row.isConnected && unique.indexOf(row) < 0) unique.push(row)
      }
      if (unique.length === 0) return

      // 1. The real send intent: find the rendered bubble that carries our draft.
      if (pending) {
        if (Date.now() - pending.at > PENDING_TTL) {
          pending = null
        } else {
          var matches = []
          for (var m = 0; m < unique.length; m++) {
            var candidateRow = unique[m]
            if (candidateRow.getAttribute('data-dshm-seen') === '1') continue
            var candidateBubble = getBubble(candidateRow)
            if (candidateBubble && rowMatchesToken(candidateRow, pending)) {
              matches.push(candidateRow)
            }
          }
          if (matches.length > 0) {
            // A newly inserted chat container can contain several old rows; the
            // message we just sent is always the last one in document order.
            var chosen = matches[matches.length - 1]
            for (var s = 0; s < matches.length; s++) matches[s].setAttribute('data-dshm-seen', '1')
            var capture = pending
            pending = null
            beginFlightSoon(chosen, getBubble(chosen), capture)
            return
          }
        }
      }

      // 2. Echo -> durable message swap (or duplicate render) during a flight.
      if (active) {
        var replacements = []
        for (var a = 0; a < unique.length; a++) {
          var rowA = unique[a]
          if (rowA.getAttribute('data-dshm-seen') === '1') continue
          var bubbleA = getBubble(rowA)
          if (bubbleA && rowMatchesToken(rowA, active)) replacements.push(rowA)
        }
        if (replacements.length > 0) {
          for (var d = 0; d < replacements.length; d++) replacements[d].setAttribute('data-dshm-seen', '1')
          var lastReplacement = replacements[replacements.length - 1]
          adoptReplacement(lastReplacement, getBubble(lastReplacement))
        }
        return
      }

      // 2b. The one-frame layout probe before a flight is equally replaceable.
      if (preparing) {
        var preparingReplacement = null
        for (var p = 0; p < unique.length; p++) {
          var rowP = unique[p]
          if (rowP.getAttribute('data-dshm-seen') === '1') continue
          var bubbleP = getBubble(rowP)
          if (bubbleP && rowMatchesToken(rowP, preparing.capture)) preparingReplacement = rowP
        }
        if (preparingReplacement) {
          preparingReplacement.setAttribute('data-dshm-seen', '1')
          var nextBubble = getBubble(preparingReplacement)
          if (nextBubble && nextBubble !== preparing.bubble) {
            if (preparing.bubble && preparing.bubble.isConnected) {
              preparing.bubble.style.opacity = preparing.prev || ''
            }
            preparing.bubble = nextBubble
            preparing.row = preparingReplacement
            preparing.prev = nextBubble.style.opacity
            nextBubble.style.opacity = '0'
          }
        }
        return
      }

      // 3. A durable row that follows just after the echo's flight completed.
      if (lastFlight && Date.now() < lastFlight.until) {
        for (var l = 0; l < unique.length; l++) {
          var rowL = unique[l]
          if (rowL.getAttribute('data-dshm-seen') === '1') continue
          var bubbleL = getBubble(rowL)
          if (bubbleL && rowMatchesToken(rowL, lastFlight)) {
            rowL.setAttribute('data-dshm-seen', '1')
          }
        }
      }
    }

    // --- the flight ----------------------------------------------------------

    function stopFlightRaf(flight) {
      if (!flight || !flight.raf) return
      try { win.cancelAnimationFrame(flight.raf) } catch (_) { /* noop */ }
      flight.raf = 0
    }

    function cancelFlight() {
      flightSeq += 1
      if (preparing) {
        var prep = preparing
        preparing = null
        if (prep.bubble) {
          try { prep.bubble.style.opacity = prep.prev || '' } catch (_) { /* noop */ }
        }
      }
      if (!active) {
        purgeLayer()
        return
      }
      var flight = active
      stopCompositorFlight(flight)
      active = null
      stopFlightRaf(flight)
      flight.timers.forEach(function (id) { win.clearTimeout(id) })
      flight.timers.clear()
      flight.bubbles.forEach(function (previous, bubble) {
        try { bubble.style.opacity = previous || '' } catch (_) { /* noop */ }
      })
      for (var c = 0; c < flight.clones.length; c++) {
        try { flight.clones[c].remove() } catch (_) { /* noop */ }
      }
      purgeLayer()
    }

    function purgeLayer() {
      if (!layer) return
      try {
        while (layer.firstChild) layer.removeChild(layer.firstChild)
      } catch (_) { /* noop */ }
    }

    function beginFlightSoon(row, bubble, capture) {
      if (!motionActive() || !bubble || !bubble.isConnected) return
      cancelFlight()
      var seq = ++flightSeq
      var previousOpacity = bubble.style.opacity
      // Hide the destination before the next paint so the hand-off is seamless.
      bubble.style.opacity = '0'
      var token = { seq: seq, row: row, bubble: bubble, capture: capture, prev: previousOpacity }
      preparing = token
      if (scrollGlide) observeScrollColumn(scrollGlide, row)
      var retries = 2

      function tryStart() {
        if (preparing !== token || seq !== flightSeq) return
        var currentBubble = token.bubble
        if (!currentBubble || !currentBubble.isConnected) {
          preparing = null
          return
        }
        var rect = currentBubble.getBoundingClientRect()
        if (rect.width < 2 || rect.height < 2) {
          if (retries <= 0) {
            preparing = null
            try { currentBubble.style.opacity = token.prev || '' } catch (_) { /* noop */ }
            return
          }
          retries -= 1
          win.requestAnimationFrame(tryStart)
          return
        }
        preparing = null
        if (!motionActive()) {
          currentBubble.style.opacity = token.prev || ''
          return
        }
        startFlightFromRect(token.row, currentBubble, capture, rect, token.prev, seq)
      }
      // The bubble is usually laid out already inside this mutation microtask.
      // Starting now avoids a blank frame between the composer clearing and
      // the clone lifting off; zero-sized nodes fall back to a frame retry.
      tryStart()
    }

    function buildClone(bubble, rect) {
      var clone = bubble.cloneNode(true)
      clone.removeAttribute('id')
      if (clone.querySelectorAll) {
        var withIds = clone.querySelectorAll('[id]')
        for (var i = 0; i < withIds.length; i++) withIds[i].removeAttribute('id')
        var controls = clone.querySelectorAll('button, a, input, textarea, select')
        for (var c = 0; c < controls.length; c++) controls[c].setAttribute('tabindex', '-1')
      }
      ;[
        'data-message-bubble', 'data-text-interaction-source', 'data-submission-echo',
        'data-chat-flow-kind', 'data-chat-flow-key', 'data-chat-anchor-key',
      ].forEach(function (name) { clone.removeAttribute(name) })
      if (clone.classList) clone.classList.add('dshm-flight')
      clone.setAttribute('data-dshm-flight', '1')
      clone.style.position = 'fixed'
      clone.style.left = rect.left + 'px'
      clone.style.top = rect.top + 'px'
      clone.style.width = rect.width + 'px'
      clone.style.height = rect.height + 'px'
      clone.style.maxWidth = 'none'
      clone.style.minWidth = '0'
      clone.style.margin = '0'
      clone.style.boxSizing = 'border-box'
      clone.style.transformOrigin = '50% 50%'
      clone.style.pointerEvents = 'none'
      clone.style.userSelect = 'none'
      clone.style.setProperty('-webkit-user-select', 'none')
      clone.style.willChange = 'transform, opacity'
      return clone
    }

    function easeOutCubic(t) {
      var p = 1 - clamp(t, 0, 1)
      return 1 - p * p * p
    }

    function overshootFactor(zeta) {
      if (zeta >= 0.9999) return 0
      var k = Math.sqrt(1 - zeta * zeta)
      return Math.exp(-Math.PI * zeta / k)
    }

    // Exact integration of x'' + 2ζωx' + ω²(x - target) = 0 over one frame.
    // Keeping (position, velocity) across target changes is what makes DSH's
    // moving destination feel caught rather than restarted.
    function advanceSpring(pos, vel, target, omega, zeta, dt) {
      if (!(dt > 0)) return [pos, vel]
      var x = pos - target
      var e, npos, nvel
      if (zeta >= 0.9999) {
        e = Math.exp(-omega * dt)
        var d = vel + omega * x
        npos = target + e * (x + d * dt)
        nvel = e * (vel - omega * d * dt)
      } else {
        var a = zeta * omega
        var wd = omega * Math.sqrt(1 - zeta * zeta)
        e = Math.exp(-a * dt)
        var c = Math.cos(wd * dt)
        var s = Math.sin(wd * dt)
        npos = target + e * (x * c + ((vel + a * x) / wd) * s)
        nvel = e * (vel * c - ((omega * omega * x + a * vel) / wd) * s)
      }
      return [npos, nvel]
    }

    function buildFlightShadow(bubble, rect) {
      var shadow = doc.createElement('div')
      shadow.className = 'dshm-flight-shadow'
      shadow.setAttribute('aria-hidden', 'true')
      shadow.style.left = rect.left + 'px'
      shadow.style.top = rect.top + 'px'
      shadow.style.width = rect.width + 'px'
      shadow.style.height = rect.height + 'px'
      try {
        var cs = win.getComputedStyle(bubble)
        var radius = cs && cs.borderRadius ? cs.borderRadius : ''
        if (!radius || radius === '0px') {
          // A whole-message stack has square outer corners even though its
          // image frame and/or text bubble are rounded; borrow a child radius
          // so the travelling shadow does not read as a hard rectangle.
          var corners = bubble.querySelectorAll ? bubble.querySelectorAll('[data-message-bubble], img, button') : []
          for (var r = 0; r < corners.length; r++) {
            var childRadius = win.getComputedStyle(corners[r]).borderRadius
            if (childRadius && childRadius !== '0px') { radius = childRadius; break }
          }
        }
        if (radius && radius !== '0px') shadow.style.borderRadius = radius
      } catch (_) { /* noop */ }
      return shadow
    }

    function latestFlightRect(flight) {
      var live = flight.latestBubble
      if (!live || !live.isConnected) return flight.lastTargetRect || flight.originRect
      var state = scrollGlide
      var raw = state && state.scroller && state.scroller.isConnected ? scrollRawTop(state) : null
      var cache = flight.rectCache
      if (!flight.rectDirty && cache && cache.el === live && raw !== null) {
        var shifted = { left: cache.left, top: cache.docTop - raw, width: cache.width, height: cache.height }
        flight.lastTargetRect = shifted
        return shifted
      }
      var rect = live.getBoundingClientRect()
      if (rect.width >= 2 && rect.height >= 2) {
        var out = { left: rect.left, top: rect.top, width: rect.width, height: rect.height }
        flight.lastTargetRect = out
        flight.rectCache = {
          el: live,
          left: rect.left,
          docTop: rect.top + (raw == null ? 0 : raw),
          width: rect.width,
          height: rect.height,
        }
        flight.rectDirty = false
        return out
      }
      return flight.lastTargetRect || flight.originRect
    }

    // The clone's layout box stays at its final bubble rect; every frame only
    // translates/scales that box from its centre. Scale is anisotropic so the
    // same bubble can stretch with upward speed and squash at the top.
    function setFlightVisual(flight, cx, cy, sx, sy, opacity, shadowOpacity, pose) {
      if (!flight.compositor) {
        var ox = (cx - flight.originCx).toFixed(2)
        var oy = (cy - flight.originCy).toFixed(2)
        var transform = 'translate3d(' + ox + 'px,' + oy + 'px,0) scale('
          + sx.toFixed(4) + ',' + sy.toFixed(4) + ')'
        flight.mainEl.style.transform = transform
        flight.mainEl.style.opacity = clamp(opacity, 0, 1).toFixed(3)
        if (flight.shadowEl) {
          flight.shadowEl.style.transform = transform
          flight.shadowEl.style.opacity = clamp(shadowOpacity, 0, 1).toFixed(3)
        }
      }
      flight.lastPose = {
        x: cx,
        y: cy,
        scaleX: sx,
        scaleY: sy,
        opacity: clamp(opacity, 0, 1),
        shadowOpacity: clamp(shadowOpacity, 0, 1),
        phase: pose && pose.phase ? pose.phase : 'flight',
        stretch: pose && pose.stretch ? pose.stretch : 0,
        squash: pose && pose.squash ? pose.squash : 0,
        strain: pose && pose.strain ? pose.strain : 0,
        over: pose && pose.over ? pose.over : 0,
        forward: pose && pose.forward ? pose.forward : 0,
        pop: pose && pose.pop ? pose.pop : 0,
        uniform: pose && pose.uniform ? pose.uniform : 1,
      }
    }

    // One continuous flight from the very first frame. There is no idle
    // materialise/lift hold: the bubble is already moving forward when the
    // draft is replaced. Position = live-target springs + a decaying forward
    // launch impulse (up into the conversation, a little toward the target);
    // the impulse gives the send its initial forward velocity and soft arc.
    function evaluateFlightPose(flight, elapsed, px, py, pvx, pvy, targetCx, targetCy) {
      var cfg = flight.cfg
      var fwd = flight.forward
      var t = Math.max(0, elapsed / 1000)
      var f = 0
      var fp = 0
      if (fwd.tau > 0) {
        var r = t / fwd.tau
        f = r * Math.exp(1 - r)
        fp = Math.exp(1 - r) * (1 - r) / fwd.tau
      }
      var cx = px + fwd.ex * f
      var cy = py + fwd.dirY * fwd.ey * f
      var vx = pvx + fwd.ex * fp
      var vy = pvy + fwd.dirY * fwd.ey * fp

      var fade = cfg.fadeMs > 0 ? clamp(t * 1000 / cfg.fadeMs, 0, 1) : 1
      var opacity = cfg.opacityFloor + (1 - cfg.opacityFloor) * easeOutCubic(fade)

      var fontBlend = 1
      if (Math.abs(flight.startScale - 1) > 0.001) {
        fontBlend = flight.startScale + (1 - flight.startScale) * easeOutCubic(clamp(t / 0.11, 0, 1))
      }
      var popShape = 0
      if (cfg.pop > 0 && cfg.popTau > 0) {
        var pr = t / cfg.popTau
        popShape = pr * Math.exp(1 - pr)
      }
      // Forward swell toward the viewer: growth is fastest right at launch,
      // peaks around popTau, then recedes as the bubble settles into the list.
      var uniform = fontBlend * (1 + cfg.pop * popShape)

      // Stretch with forward speed (normalised against the impulse's initial
      // vertical speed; ramps in over 40ms so the first frame is never already
      // pinned at maximum stretch).
      var stretch = 0
      var forwardSpeed0 = fwd.ey > 0 && fwd.tau > 0 ? fwd.ey * Math.E / fwd.tau : 0
      if (forwardSpeed0 > 1) {
        var fwdVel = fwd.dirY * vy
        var ramp = clamp(t / 0.04, 0, 1)
        stretch = cfg.stretch * clamp((fwdVel / forwardSpeed0) * ramp, 0, 1.3)
      }

      // Squash at the top of the forward arc. over is normalised to the
      // expected apex height for this geometry, so the jelly stays proportional
      // whether the bubble travels 80px or 800px.
      var overExcess = fwd.dirY < 0 ? targetCy - cy : cy - targetCy
      var over = 0
      if (cfg.squash > 0 && flight.overUnitPx > 0.001) {
        over = clamp(overExcess / flight.overUnitPx, 0, 1.35)
      }
      var squash = cfg.squash * Math.pow(over, 1.4)
      var strain = stretch - squash
      var sx = uniform * (1 - cfg.widen * strain)
      var sy = uniform * (1 + strain)

      var dist = Math.sqrt((cx - targetCx) * (cx - targetCx) + (cy - targetCy) * (cy - targetCy))
      var shadow = flight.shadowOpacity * Math.pow(clamp(dist / Math.max(60, flight.initialDist), 0, 1), 0.8)
      return {
        x: cx, y: cy, vx: vx, vy: vy,
        sx: sx, sy: sy, opacity: opacity, shadow: shadow,
        targetCx: targetCx, targetCy: targetCy,
        pose: {
          phase: 'flight', stretch: stretch, squash: squash, strain: strain, over: over,
          forward: f, pop: popShape, uniform: uniform,
        },
      }
    }

    function paintFlight(flight, elapsed) {
      var sp = flight.spring
      var evaluated = evaluateFlightPose(
        flight, elapsed, sp.x, sp.y, sp.vx, sp.vy, sp.targetCx, sp.targetCy,
      )
      setFlightVisual(flight, evaluated.x, evaluated.y, evaluated.sx, evaluated.sy,
        evaluated.opacity, evaluated.shadow, evaluated.pose)
      var cx = evaluated.x
      var cy = evaluated.y
      flight.lastPose.elapsed = elapsed
      flight.lastPose.velocityX = evaluated.vx
      flight.lastPose.velocityY = evaluated.vy
      flight.lastPose.errorX = cx - sp.targetCx
      flight.lastPose.errorY = cy - sp.targetCy
      return { x: cx, y: cy, vx: evaluated.vx, vy: evaluated.vy }
    }

    function advanceFlight(flight, elapsed) {
      var sp = flight.spring
      var cfg = flight.cfg
      // Re-read the live destination before integrating: any DSH scroll,
      // fold or echo->durable swap becomes a target move, not a restart.
      var rect = latestFlightRect(flight)
      sp.targetCx = rect.left + rect.width / 2
      sp.targetCy = rect.top + rect.height / 2
      var dt = Math.min(0.1, Math.max(0, (elapsed - sp.lastMs) / 1000))
      sp.lastMs = elapsed
      var rx = advanceSpring(sp.x, sp.vx, sp.targetCx, cfg.omegaX, cfg.zetaX, dt)
      var ry = advanceSpring(sp.y, sp.vy, sp.targetCy, cfg.omegaY, cfg.zetaY, dt)
      sp.x = rx[0]
      sp.vx = rx[1]
      sp.y = ry[0]
      sp.vy = ry[1]
    }

    function paintLanding(flight) {
      var rect = latestFlightRect(flight)
      var cx = rect.left + rect.width / 2
      var cy = rect.top + rect.height / 2
      setFlightVisual(flight, cx, cy, 1, 1, 1, 0, {
        phase: 'landed', stretch: 0, squash: 0, strain: 0, over: 0, forward: 0, pop: 0, uniform: 1,
      })
      if (flight.spring) {
        flight.spring.x = cx
        flight.spring.y = cy
        flight.spring.vx = 0
        flight.spring.vy = 0
      }
    }

    // Compose the launch/spring/jelly curve into compositor keyframes. Once
    // attached, transform/opacity run on Chromium's animation thread: a busy
    // DSH main thread (streaming turn UI, React commits) can no longer freeze
    // the visible flight between frames. rAF only tracks the live destination
    // with a small uncoupled anchor and decides when to hand off.
    function buildCompositorFrames(flight, targetCx, targetCy) {
      var cfg = flight.cfg
      // 4ms samples keep the compositor's linear keyframe interpolation within
      // a few hundredths of a pixel of the analytic curve, so the rAF anchor
      // correction never introduces a visible micro-reversal around the apex.
      var stepMs = 4
      var maxSteps = Math.ceil(cfg.maxMs / stepMs)
      var states = [{
        t: 0, x: flight.startCx, y: flight.startCy, vx: 0, vy: 0,
        ev: evaluateFlightPose(flight, 0, flight.startCx, flight.startCy, 0, 0, targetCx, targetCy),
      }]
      var sx = flight.startCx
      var sy = flight.startCy
      var vx = 0
      var vy = 0
      var endMs = cfg.maxMs
      for (var i = 1; i <= maxSteps; i++) {
        var dt = stepMs / 1000
        var rx = advanceSpring(sx, vx, targetCx, cfg.omegaX, cfg.zetaX, dt)
        var ry = advanceSpring(sy, vy, targetCy, cfg.omegaY, cfg.zetaY, dt)
        sx = rx[0]; vx = rx[1]; sy = ry[0]; vy = ry[1]
        var t = i * stepMs
        var ev = evaluateFlightPose(flight, t, sx, sy, vx, vy, targetCx, targetCy)
        states.push({ t: t, x: sx, y: sy, vx: vx, vy: vy, ev: ev })
        // Settle on the VISIBLE pose (spring + forward impulse + jelly), not
        // the bare spring: the impulse still adds a few px after the spring
        // alone converges, and cutting there would snap at hand-off.
        if (t > 60 && Math.hypot(ev.x - targetCx, ev.y - targetCy) <= cfg.settlePx
          && Math.hypot(ev.vx, ev.vy) <= cfg.settleVel) {
          endMs = t
          break
        }
      }
      if (endMs < 120) endMs = 120
      var count = states.length
      var frames = []
      var shadowFrames = []
      for (var s = 0; s < count; s++) {
        var st = states[s]
        var ev2 = st.ev
        var tx = ev2.x - targetCx
        var ty = ev2.y - targetCy
        var transform = 'translate3d(' + tx.toFixed(2) + 'px,' + ty.toFixed(2) + 'px,0) scale('
          + ev2.sx.toFixed(4) + ',' + ev2.sy.toFixed(4) + ')'
        var offset = count > 1 ? s / (count - 1) : 1
        frames.push({
          offset: offset,
          transform: transform,
          opacity: clamp(ev2.opacity, 0, 1).toFixed(3),
        })
        shadowFrames.push({
          offset: offset,
          transform: transform,
          opacity: clamp(ev2.shadow, 0, 1).toFixed(3),
        })
      }
      return { duration: Math.max(1, states[count - 1].t), frames: frames, shadowFrames: shadowFrames }
    }

    function attachCompositorFlight(flight, layerEl, clone, shadow, rect) {
      if (!layerEl || !shadow || !clone || typeof clone.animate !== 'function' || typeof shadow.animate !== 'function') {
        return false
      }
      var built = null
      try { built = buildCompositorFrames(flight, flight.originCx, flight.originCy) } catch (_) { built = null }
      if (!built || !built.frames || built.frames.length < 2) return false
      var anchor = doc.createElement('div')
      anchor.className = 'dshm-flight-anchor'
      anchor.setAttribute('aria-hidden', 'true')
      anchor.style.position = 'fixed'
      anchor.style.left = rect.left + 'px'
      anchor.style.top = rect.top + 'px'
      anchor.style.width = rect.width + 'px'
      anchor.style.height = rect.height + 'px'
      anchor.style.pointerEvents = 'none'
      anchor.style.willChange = 'transform'

      function place(child) {
        child.style.position = 'absolute'
        child.style.left = '0'
        child.style.top = '0'
        child.style.width = '100%'
        child.style.height = '100%'
        child.style.maxWidth = 'none'
        child.style.minWidth = '0'
        child.style.margin = '0'
      }
      place(shadow)
      place(clone)
      anchor.appendChild(shadow)
      anchor.appendChild(clone)
      layerEl.appendChild(anchor)

      var opts = { duration: built.duration, fill: 'both', easing: 'linear' }
      var cloneAnim = clone.animate(built.frames, opts)
      var shadowAnim = shadow.animate(built.shadowFrames, opts)
      try {
        cloneAnim.startTime = flight.startedAt
        shadowAnim.startTime = flight.startedAt
      } catch (_) { /* noop */ }
      flight.anchorEl = anchor
      flight.compositor = {
        endMs: built.duration,
        staticSpring: {
          x: flight.startCx,
          y: flight.startCy,
          vx: 0,
          vy: 0,
          lastMs: 0,
        },
        anchorX: 0,
        anchorY: 0,
        animations: [cloneAnim, shadowAnim],
      }
      return true
    }

    function updateCompositorAnchor(flight, elapsed, livePose) {
      var comp = flight.compositor
      if (!comp || !flight.anchorEl) return
      // The clone's own compositor animation follows a fixed base target T0.
      // Advance a matching local copy of that same base spring, then place the
      // anchor at (live controller pose - base pose). With a stationary target
      // the anchor stays at 0; when DSH moves/retargets the row, the live
      // spring path is restored exactly while the child layer can keep moving
      // on the compositor if the main thread stalls.
      var cfg = flight.cfg
      var ss = comp.staticSpring
      var dt = Math.min(0.1, Math.max(0, (elapsed - ss.lastMs) / 1000))
      ss.lastMs = elapsed
      var rx = advanceSpring(ss.x, ss.vx, flight.originCx, cfg.omegaX, cfg.zetaX, dt)
      var ry = advanceSpring(ss.y, ss.vy, flight.originCy, cfg.omegaY, cfg.zetaY, dt)
      ss.x = rx[0]; ss.vx = rx[1]; ss.y = ry[0]; ss.vy = ry[1]
      var base = evaluateFlightPose(flight, elapsed, ss.x, ss.y, ss.vx, ss.vy, flight.originCx, flight.originCy)
      comp.anchorX = livePose.x - base.x
      comp.anchorY = livePose.y - base.y
      flight.anchorEl.style.transform = 'translate3d(' + comp.anchorX.toFixed(2) + 'px,' + comp.anchorY.toFixed(2) + 'px,0)'
    }

    function stopCompositorFlight(flight) {
      var comp = flight && flight.compositor
      if (!comp || !comp.animations) return
      for (var i = 0; i < comp.animations.length; i++) {
        try { comp.animations[i].cancel() } catch (_) { /* noop */ }
      }
      comp.animations = []
    }

    function startFlightFromRect(row, bubble, capture, rect, previousOpacity, seq) {
      if (!motionActive() || !bubble.isConnected || seq !== flightSeq) {
        try { bubble.style.opacity = previousOpacity || '' } catch (_) { /* noop */ }
        return
      }
      var vw = win.innerWidth || doc.documentElement.clientWidth || 0
      var vh = win.innerHeight || doc.documentElement.clientHeight || 0
      var destCx = rect.left + rect.width / 2
      var destCy = rect.top + rect.height / 2
      // If the destination is not actually on screen, let the native UI show it:
      // a flight that lands outside the viewport would only hide real content.
      if (vw < 24 || vh < 24 || destCx < 8 || destCx > vw - 8 || destCy < 16 || destCy > vh - 16) {
        bubble.style.opacity = previousOpacity || ''
        return
      }

      var cfg = intensityConfig()
      var src = capture.rect
      var srcOriginCx = src.left + src.width / 2
      var srcOriginCy = src.top + src.height / 2

      // Font-step continuity: real composer text can be slightly larger than
      // rendered bubble text. Match the clone to the draft's apparent font
      // size at launch, then let the flight relax it to the bubble's own scale.
      // For equal fonts (the usual DSH case) this is exactly 1.
      var bubbleFont = 0
      try { bubbleFont = parseFloat(win.getComputedStyle(bubble).fontSize) || 0 } catch (_) { bubbleFont = 0 }
      var startScale = 1
      if (capture.fontSize > 0 && bubbleFont > 0) {
        startScale = clamp(capture.fontSize / bubbleFont, 0.92, 1.12)
      }
      // Image-only messages have no text size to match; materialising from
      // the composer's 64px thumbnail footprint at that scale (then growing
      // as they fly) keeps the large final gallery from popping huge over the
      // composer on frame one.
      if (capture.hasMedia && !capture.text) {
        var fitScale = Math.min(src.width / Math.max(1, rect.width), src.height / Math.max(1, rect.height))
        startScale = clamp(fitScale, 0.32, 1)
      }

      // When the target is a whole stack (media + caption), align the inner
      // text bubble with the draft glyphs instead of aligning the stack
      // midpoint: the picture then rises above the same words that were just
      // typed while the caption stays under the caret until launch.
      var innerBubble = null
      try {
        innerBubble = bubble.matches && bubble.matches('[data-message-bubble]')
          ? bubble
          : (bubble.querySelector ? bubble.querySelector('[data-message-bubble]') : null)
      } catch (_) { innerBubble = null }
      var alignX = 0
      var alignY = 0
      if (innerBubble && innerBubble !== bubble) {
        var stackBox = bubble.getBoundingClientRect()
        var innerBox = innerBubble.getBoundingClientRect()
        if (stackBox.width > 1 && stackBox.height > 1) {
          alignX = (innerBox.left + innerBox.width / 2) - (stackBox.left + stackBox.width / 2)
          alignY = (innerBox.top + innerBox.height / 2) - (stackBox.top + stackBox.height / 2)
        }
      }
      var srcCx = srcOriginCx - alignX * startScale
      var srcCy = srcOriginCy - alignY * startScale
      var toTargetX = destCx - srcCx
      var toTargetY = destCy - srcCy
      var absDx = Math.abs(toTargetX)
      var absDy = Math.abs(toTargetY)
      // Forward is into the conversation. DSH mounts a new user row at the
      // composer's bottom edge and only then scrolls it into its resting slot;
      // for a few frames the freshly mounted target can sit 10-30px BELOW the
      // draft even though the real motion is upward. Choosing the launch sign
      // from that transient rect made even-numbered sends fire downward, then
      // snap back up when scroll follow arrived ("direction reversed").
      // Only treat the destination as genuinely below when it is far below
      // the composer, not when it is merely waiting for tail scroll.
      var dirY = toTargetY > Math.max(180, vh * 0.18) ? 1 : -1
      var baseRise = clamp(Math.max(rect.height * 1.65, absDx * 0.16, absDy * 0.40), 24, 130)
      var forwardEy = baseRise * cfg.forwardScale
      if (dirY < 0) {
        // Never let the forward arc poke above the viewport.
        var roomAbove = Math.max(0, rect.top - 8)
        forwardEy = Math.min(forwardEy, roomAbove / 0.65)
        if (forwardEy < 4) forwardEy = 0
      }
      var forwardEx = absDx > 2
        ? (toTargetX > 0 ? 1 : -1) * Math.min(absDx * 0.027, 30) * cfg.forwardScale
        : 0
      var initialDist = Math.sqrt(absDx * absDx + absDy * absDy)
      var overUnitPx = Math.max(6, Math.abs(forwardEy) * cfg.overUnit + absDy * overshootFactor(cfg.zetaY))

      var layerEl = ensureLayer()
      var clone = buildClone(bubble, rect)
      var flight = {
        seq: seq,
        text: capture.text,
        hasMedia: !!capture.hasMedia,
        alignX: alignX,
        alignY: alignY,
        cfg: cfg,
        targetRow: row,
        latestRow: row,
        latestBubble: bubble,
        originCx: destCx,
        originCy: destCy,
        originRect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        lastTargetRect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        rectCache: null,
        rectDirty: true,
        startCx: srcCx,
        startCy: srcCy,
        startScale: startScale,
        initialDx: absDx,
        initialDy: absDy,
        initialDist: initialDist,
        forward: {
          ex: forwardEx,
          ey: forwardEy,
          dirY: dirY,
          tau: cfg.forwardTau,
        },
        overUnitPx: overUnitPx,
        spring: {
          x: srcCx,
          y: srcCy,
          vx: 0,
          vy: 0,
          targetCx: destCx,
          targetCy: destCy,
          lastMs: 0,
        },
        shadowOpacity: Math.min(1, 0.56 + cfg.forwardScale * 0.22),
        shadowEl: null,
        mainEl: clone,
        lastPose: null,
        startedAt: 0,
        raf: 0,
        bubbles: new Map(),
        clones: [],
        timers: new Set(),
      }
      flight.bubbles.set(bubble, previousOpacity)
      active = flight

      // Soft drop shadow on its own composited layer: transforms and opacity
      // only, so the moving bubble never repaints a blurry box-shadow.
      var shadow = buildFlightShadow(bubble, rect)
      flight.shadowEl = shadow

      flight.startedAt = nowMs()
      var composited = attachCompositorFlight(flight, layerEl, clone, shadow, rect)
      if (composited) {
        flight.clones.push(flight.anchorEl)
      } else {
        flight.clones.push(shadow)
        layerEl.appendChild(shadow)
        layerEl.appendChild(clone)
        flight.clones.push(clone)
      }
      // First paint is synchronous with the send mutation: the full bubble is
      // already visible around the draft (opacity floor), and the very next
      // animation frame advances it forward under the launch impulse. No hold.
      paintFlight(flight, 0)
      var stepFlight = function () {
        if (active !== flight) return
        flight.raf = 0
        var elapsed = nowMs() - flight.startedAt
        advanceFlight(flight, elapsed)
        if (elapsed >= cfg.maxMs) {
          completeFlight(flight)
          return
        }
        var pose = paintFlight(flight, elapsed)
        if (flight.compositor) updateCompositorAnchor(flight, elapsed, pose)
        var error = Math.hypot(pose.x - flight.spring.targetCx, pose.y - flight.spring.targetCy)
        var speed = Math.hypot(pose.vx, pose.vy)
        if (elapsed > 60 && error <= cfg.settlePx && speed <= cfg.settleVel) {
          completeFlight(flight)
          return
        }
        flight.raf = win.requestAnimationFrame(stepFlight)
      }
      flight.raf = win.requestAnimationFrame(stepFlight)

      // Hidden/background pages may throttle rAF; still land deterministically.
      var fallback = win.setTimeout(function () {
        if (active !== flight) return
        completeFlight(flight)
      }, cfg.maxMs + 600)
      flight.timers.add(fallback)
    }

    function adoptReplacement(row, bubble) {
      if (!active || !row || !bubble || !bubble.isConnected) return
      if (row === active.targetRow || active.bubbles.has(bubble)) return
      active.bubbles.set(bubble, bubble.style.opacity)
      bubble.style.opacity = '0'
      active.latestRow = row
      active.latestBubble = bubble
      active.rectDirty = true
      active.rectCache = null
    }

    function findNewestMatchingTarget(token) {
      var rows = doc.querySelectorAll('[data-submission-echo], [data-chat-flow-kind="user"], [data-chat-flow-kind="steering"]')
      for (var i = rows.length - 1; i >= 0; i--) {
        var row = rows[i]
        if (!row.isConnected || (row.closest && row.closest('.dshm-layer'))) continue
        if (rowMatchesToken(row, token)) return getBubble(row)
      }
      return null
    }

    function completeFlight(flight) {
      if (active !== flight) return
      // Make sure the last painted position is the clone's exact landing on
      // the live bubble, even when completed by the fallback timer.
      paintLanding(flight)
      stopCompositorFlight(flight)
      active = null
      stopFlightRaf(flight)
      flight.timers.forEach(function (id) { win.clearTimeout(id) })
      flight.timers.clear()
      for (var c = 0; c < flight.clones.length; c++) {
        try { flight.clones[c].remove() } catch (_) { /* noop */ }
      }
      purgeLayer()

      var finalBubble = flight.latestBubble && flight.latestBubble.isConnected ? flight.latestBubble : null
      if (!finalBubble) finalBubble = findNewestMatchingTarget(flight)

      // Every hidden bubble regains its natural opacity in the same task that
      // removes the landed clone, so the swap happens between frames and the
      // message never blinks or fades back in at a different spot.
      flight.bubbles.forEach(function (previous, bubble) {
        try { bubble.style.opacity = previous || '' } catch (_) { /* noop */ }
      })
      if (finalBubble && finalBubble.style.opacity === '0') {
        try { finalBubble.style.opacity = '' } catch (_) { /* noop */ }
      }
      lastFlight = { text: flight.text, hasMedia: !!flight.hasMedia, until: Date.now() + DEDUPE_TTL }
    }

    // --- public surface ------------------------------------------------------

    var runtime = {
      version: '0.1.0',
      start: start,
      stop: stop,
      getPrefs: getPrefs,
      setPrefs: setPrefs,
      subscribe: subscribe,
      setSkinApplier: setSkinApplier,
      isMotionEnabled: motionActive,
      isReducedMotion: function () { return systemReducedMotion(win) },
      cancelFlight: cancelFlight,
      getState: function () {
        return {
          prefs: getPrefs(),
          motionActive: motionActive(),
          pending: !!pending,
          preparing: !!preparing,
          active: !!active,
        }
      },
      _internal: {
        CLAUDE_TOKENS: CLAUDE_TOKENS,
        INTENSITY: INTENSITY,
        sameText: sameText,
        getScrollGlide: function () {
          if (!scrollGlide) return null
          var g = scrollGlide.glide
          return {
                lastTop: Math.round(scrollGlide.lastTop * 10) / 10,
                nativeSmoothUntil: Math.round(scrollGlide.nativeSmoothUntil),
                userPointer: !!scrollGlide.userPointer,
                virtualTop: scrollGlide.virtualTop == null ? null : Math.round(scrollGlide.virtualTop * 10) / 10,
                virtualHold: !!scrollGlide.virtualHold,
                raf: scrollGlide.raf || 0,
                glide: g
                  ? {
                  from: Math.round(g.from * 10) / 10,
                  to: Math.round(g.to * 10) / 10,
                  vel: Math.round(g.vel * 10) / 10,
                      elapsed: Math.round((nowMs() - g.startedAt) * 10) / 10,
                      focus: !!g.focus,
                      stream: !!g.stream,
                      hold: !!g.hold,
                      omega: g.omega == null ? SCROLL_SPRING_OMEGA : g.omega,
                    }
              : null,
          }
        },
        getTurnFocus: function () {
          return {
            mode: turnFocus.mode,
            armed: !!turnFocus.armed,
            running: !!turnFocus.running,
            sawRunning: !!turnFocus.sawRunning,
            doneForRun: !!turnFocus.doneForRun,
            userDetached: !!turnFocus.userDetached,
                focusing: !!turnFocus.focusing,
                timer: !!turnFocus.timer,
                attempts: turnFocus.attempts || 0,
                pinDisabled: !!turnFocus.pinDisabled,
                roundBaseTurn: turnFocus.roundBaseEl ? (turnFocus.roundBaseEl.getAttribute('data-chat-turn') || '') : '',
                lockTailUntil: turnFocus.lockTailUntil ? Math.round(turnFocus.lockTailUntil) : 0,
                streamPin: {
                  active: !!streamPin.active,
                  turn: streamPin.turn == null ? '' : String(streamPin.turn),
                  target: streamPin.target == null ? null : Math.round(streamPin.target * 10) / 10,
                },
                lastResult: turnFocus.lastResult ? Object.assign({}, turnFocus.lastResult) : null,
          }
        },
        setTurnFocusMode: function (mode) {
          if (!Object.prototype.hasOwnProperty.call(TURN_FOCUS_MODES, mode)) return false
          turnFocus.mode = mode
          return true
        },
        getFlight: function () {
          if (!active) return null
          var f = active
          var p = f.lastPose || {}
          var sp = f.spring
          return {
            phase: p.phase || 'flight',
            elapsed: Math.round((nowMs() - f.startedAt) * 10) / 10,
            launched: true,
            startX: f.startCx == null ? null : Math.round(f.startCx * 10) / 10,
            startY: f.startCy == null ? null : Math.round(f.startCy * 10) / 10,
            startScale: f.startScale == null ? 1 : Math.round(f.startScale * 1000) / 1000,
            hasMedia: !!f.hasMedia,
            x: p.x == null ? null : Math.round(p.x * 10) / 10,
            y: p.y == null ? null : Math.round(p.y * 10) / 10,
            scaleX: p.scaleX == null ? null : Math.round(p.scaleX * 10000) / 10000,
            scaleY: p.scaleY == null ? null : Math.round(p.scaleY * 10000) / 10000,
            uniform: p.uniform == null ? 1 : Math.round(p.uniform * 10000) / 10000,
            swell: p.uniform == null ? 0 : Math.round((p.uniform - 1) * 10000) / 10000,
            forward: p.forward ? Math.round(p.forward * 1000) / 1000 : 0,
            pop: p.pop ? Math.round(p.pop * 1000) / 1000 : 0,
            stretch: p.stretch ? Math.round(p.stretch * 10000) / 10000 : 0,
            squash: p.squash ? Math.round(p.squash * 10000) / 10000 : 0,
            over: p.over ? Math.round(p.over * 1000) / 1000 : 0,
            opacity: p.opacity == null ? 1 : Math.round(p.opacity * 1000) / 1000,
            vx: p.velocityX == null ? 0 : Math.round(p.velocityX),
            vy: p.velocityY == null ? 0 : Math.round(p.velocityY),
            springVx: sp ? Math.round(sp.vx) : 0,
            springVy: sp ? Math.round(sp.vy) : 0,
            errorX: p.errorX == null ? null : Math.round(p.errorX * 100) / 100,
            errorY: p.errorY == null ? null : Math.round(p.errorY * 100) / 100,
            targetX: sp ? Math.round(sp.targetCx * 10) / 10 : null,
            targetY: sp ? Math.round(sp.targetCy * 10) / 10 : null,
            startDistanceX: Math.round(f.initialDx * 10) / 10,
            startDistanceY: Math.round(f.initialDy * 10) / 10,
            forwardLift: Math.round(f.forward.ey * 10) / 10,
            forwardRight: Math.round(f.forward.ex * 10) / 10,
            dirY: f.forward ? f.forward.dirY : -1,
          }
        },
      },
    }
    return runtime
  }

  global.DshMotionRuntime = Object.freeze({
    createRuntime: createRuntime,
    CLAUDE_TOKENS: CLAUDE_TOKENS,
    DEFAULT_PREFS: DEFAULT_PREFS,
    INTENSITY: INTENSITY,
    STORAGE_KEY: STORAGE_KEY,
    normalizePrefs: normalizePrefs,
  })
})(typeof window !== 'undefined' ? window : globalThis)
