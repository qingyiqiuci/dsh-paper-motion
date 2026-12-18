/* Paper Motion — DSH client entry.
 *
 * This file is concatenated after src/runtime.js inside the generated
 * src/client.js. MOTION_CSS and React are supplied by that wrapper; `module`
 * and `exports` are the factory's own CommonJS-like exports.
 */

var motionApi = window.DshMotionRuntime

function ensureMotionStyle() {
  var style = document.querySelector('style[data-dsh-motion-style]')
  if (!style) {
    style = document.createElement('style')
    style.setAttribute('data-dsh-motion-style', '1')
    ;(document.head || document.documentElement).appendChild(style)
  }
  if (style.textContent !== MOTION_CSS) style.textContent = MOTION_CSS
  return style
}

function motionSettingsCopy() {
  var lang = ''
  try { lang = String(document.documentElement.lang || '') } catch (_) { /* noop */ }
  var zh = lang ? lang.toLowerCase().indexOf('zh') === 0 : true
  if (zh) {
    return {
      title: '纸间动效',
      desc: '文字从输入框飞入对话，配以 Claude 中性配色与流畅动效。',
      group: '动效强度',
      skinHint: '切换 Claude 配色与不透明浮层（正文保持原生无衬线）',
      modes: { off: '关', calm: '克制', balanced: '平衡', lively: '灵动' },
      skin: '暖纸',
    }
  }
  return {
    title: 'Paper Motion',
    desc: 'Draft text lifts out of the composer and lands in the chat, with Claude neutrals and fluid motion.',
    group: 'Motion intensity',
    skinHint: 'Toggle Claude palette and opaque surfaces; text keeps the native sans-serif',
    modes: { off: 'Off', calm: 'Calm', balanced: 'Balanced', lively: 'Lively' },
    skin: 'Warm paper',
  }
}

function createMotionSettingsRow(ctx, runtime) {
  return function MotionSettingsRow() {
    var state = React.useState(function () { return runtime.getPrefs() })
    var prefs = state[0]
    var setPrefs = state[1]

    React.useEffect(function () {
      return runtime.subscribe(setPrefs)
    }, [])

    React.useEffect(function () {
      var bump = function () { setPrefs(runtime.getPrefs()) }
      var off = null
      try { off = ctx.on ? ctx.on('locale/change', bump) : null } catch (_) { off = null }
      return function () { if (typeof off === 'function') { try { off() } catch (_) { /* noop */ } } }
    }, [])

    var copy = motionSettingsCopy()
    var activeMode = prefs.enabled ? prefs.intensity : 'off'
    var orderedModes = ['off', 'calm', 'balanced', 'lively']

    function selectMode(mode) {
      if (mode === 'off') runtime.setPrefs({ enabled: false })
      else runtime.setPrefs({ enabled: true, intensity: mode })
    }

    var modeButtons = orderedModes.map(function (mode) {
      var selected = activeMode === mode
      return React.createElement('button', {
        key: mode,
        type: 'button',
        role: 'radio',
        'aria-checked': selected,
        'data-active': selected ? '' : undefined,
        className: 'dshm-seg-btn',
        onClick: function () { selectMode(mode) },
      }, copy.modes[mode])
    })

    return React.createElement('div', { className: 'dshm-settings', 'data-dsh-motion-settings': '' },
      React.createElement('div', { className: 'dshm-settings-head' },
        React.createElement('div', { className: 'dshm-settings-title' }, copy.title),
        React.createElement('div', { className: 'dshm-settings-desc' }, copy.desc)
      ),
      React.createElement('div', { className: 'dshm-settings-controls' },
        React.createElement('div', {
          className: 'dshm-seg',
          role: 'radiogroup',
          'aria-label': copy.group,
        }, modeButtons),
        React.createElement('button', {
          type: 'button',
          className: 'dshm-skin-toggle',
          'aria-pressed': !!prefs.skin,
          'data-on': prefs.skin ? '' : undefined,
          title: copy.skinHint,
          'aria-label': copy.skin,
          onClick: function () { runtime.setPrefs({ skin: !prefs.skin }) },
        },
          React.createElement('span', { key: 'dot', className: 'dshm-skin-dot', 'aria-hidden': 'true' }),
          copy.skin
        )
      )
    )
  }
}

function applyMotionPlugin(ctx) {
  ensureMotionStyle()

  var runtime = motionApi.createRuntime({})
  window.__DSH_MOTION__ = runtime
  window.__DSH_MOTION_VERSION__ = runtime.version

  var theme = null
  var skinDispose = null

  function applySkin(enabled) {
    if (skinDispose) {
      try { skinDispose() } catch (_) { /* noop */ }
      skinDispose = null
    }
    if (!enabled || !theme || typeof theme.overrideTokens !== 'function') return
    try {
      skinDispose = theme.overrideTokens('dsh-motion', motionApi.CLAUDE_TOKENS)
    } catch (error) {
      skinDispose = null
      try { console.warn('[dsh-motion] could not install warm-paper tokens', error) } catch (_) { /* noop */ }
    }
  }

  runtime.setSkinApplier(applySkin)

  // Theme is optional: the CSS fallback keeps the skin whole without it.
  theme = ctx.get('theme') || null
  if (theme) {
    applySkin(runtime.getPrefs().skin)
  } else {
    try {
      ctx.inject(['theme'], function (sub) {
        theme = sub.theme
        applySkin(runtime.getPrefs().skin)
      })
    } catch (error) {
      try { console.warn('[dsh-motion] theme service unavailable; using CSS fallback tokens', error) } catch (_) { /* noop */ }
    }
  }

  ctx.effect(function () {
    var stop = runtime.start()
    return function () {
      try { stop() } catch (_) { /* noop */ }
      if (theme && skinDispose) {
        try { skinDispose() } catch (_) { /* noop */ }
        skinDispose = null
      }
      if (window.__DSH_MOTION__ === runtime) {
        delete window.__DSH_MOTION__
        delete window.__DSH_MOTION_VERSION__
      }
    }
  }, 'dsh-motion: runtime')

  if (!React || !ctx.slots) return
  try {
    ctx.slots.inject('settings.general.item', function () {
      return ctx.slots.register({
        name: 'settings.general.item',
        id: 'dsh-motion',
        order: 26,
      }, createMotionSettingsRow(ctx, runtime))
    })
  } catch (error) {
    try { console.warn('[dsh-motion] settings row unavailable', error) } catch (_) { /* noop */ }
  }
}

if (motionApi) {
  module.exports.apply = applyMotionPlugin
  module.exports.inject = ['slots']
} else {
  module.exports.apply = function () {}
  module.exports.inject = []
}
