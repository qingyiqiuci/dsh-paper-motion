/* Paper Motion preview harness: wires a plain-DOM chat mock to the real
 * plugin runtime (src/runtime.js) and real stylesheet (src/motion.css). */
(function () {
  'use strict'

  var api = window.DshMotionRuntime
  if (!api) return

  var runtime = api.createRuntime({ storage: window.localStorage })
  window.__DSH_MOTION__ = runtime

  var params = new URLSearchParams(window.location.search)
  var requestedMode = params.get('mode')
  if (requestedMode === 'off') runtime.setPrefs({ enabled: false })
  else if (requestedMode === 'calm' || requestedMode === 'balanced' || requestedMode === 'lively') {
    runtime.setPrefs({ enabled: true, intensity: requestedMode })
  }
  if (params.get('skin') === '0') runtime.setPrefs({ skin: false })
  if (params.get('skin') === '1') runtime.setPrefs({ skin: true })

  var input = document.getElementById('pv-input')
  var sendButton = document.getElementById('pv-send')
  var flow = document.getElementById('pv-flow')
  var scroll = document.getElementById('pv-scroll')
  var modeButtons = Array.prototype.slice.call(document.querySelectorAll('.pv-tool[data-mode]'))
  var skinButton = document.getElementById('pv-skin')
  var themeButton = document.getElementById('pv-theme')
  var replayButton = document.getElementById('pv-replay')
  var accentChip = document.querySelector('.pv-chip-accent')

  var seq = 0
  var composing = false
  var replyIndex = 0
  var replayLock = false

  var MODE_LABELS = { calm: '克制', balanced: '平衡', lively: '灵动' }
  var REPLAY_LINES = [
    '把今天的心情，写成一小段温柔的话。',
    '慢一点，也是一种抵达。',
    '给忙碌留一扇窗，让风进来。',
    '把复杂的事，讲给将来的自己听。',
  ]

  function scrollToBottom() {
    scroll.scrollTop = scroll.scrollHeight
  }

  function syncControls() {
    var prefs = runtime.getPrefs()
    var activeMode = prefs.enabled ? prefs.intensity : 'off'
    modeButtons.forEach(function (button) {
      var selected = button.getAttribute('data-mode') === activeMode
      button.toggleAttribute('data-active', selected)
      button.setAttribute('aria-checked', selected ? 'true' : 'false')
    })
    skinButton.setAttribute('aria-pressed', prefs.skin ? 'true' : 'false')
    skinButton.toggleAttribute('data-active', prefs.skin)
    if (accentChip) {
      accentChip.textContent = (prefs.skin ? '暖纸' : '原生') + ' · ' + (activeMode === 'off' ? '关' : MODE_LABELS[activeMode])
    }
  }

  function updateSendState() {
    var empty = String(input.innerText || input.textContent || '').replace(/\u00a0/g, ' ').trim() === ''
    sendButton.disabled = empty
  }

  function setDark(dark) {
    document.body.toggleAttribute('data-ds-dark-theme', dark)
    document.body.toggleAttribute('data-pv-dark', dark)
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
    themeButton.textContent = dark ? '浅色' : '深色'
    themeButton.toggleAttribute('data-active', dark)
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
  }

  function timeLabel() {
    var now = new Date()
    var hh = String(now.getHours()).padStart(2, '0')
    var mm = String(now.getMinutes()).padStart(2, '0')
    return hh + ':' + mm
  }

  function addUserMessage(text) {
    seq += 1
    var row = document.createElement('article')
    row.className = 'pv-flow-item pv-user'
    row.setAttribute('data-chat-flow-kind', 'user')
    row.setAttribute('data-chat-flow-key', 'preview-user-' + seq)

    var bubble = document.createElement('div')
    bubble.className = 'pv-bubble'
    bubble.setAttribute('data-message-bubble', '')
    bubble.textContent = text

    var meta = document.createElement('div')
    meta.className = 'pv-meta'
    meta.textContent = timeLabel() + ' · 已送达'

    row.appendChild(bubble)
    row.appendChild(meta)
    flow.appendChild(row)
    scrollToBottom()
  }

  var REPLY_TEMPLATES = [
    function (text) {
      return (
        '<div class="pv-assistant-head"><span class="pv-asterisk" aria-hidden="true">✳</span><span>Harness</span><span class="pv-head-dot">·</span><span>' + timeLabel() + '</span></div>' +
        '<div class="pv-md _markdown">' +
        '<h2>把话放轻，它会自己发光</h2>' +
        '<p>你刚才写的是：<em>“' + escapeHtml(text) + '”</em></p>' +
        '<p>这句话已经很好。若想让它再多一点温度，可以试着把抽象的祝愿，换成一个具体的小画面：</p>' +
        '<blockquote>“慢一点，也是一种抵达。就像黄昏里的那束光，不催人，却把回家的路照得很清楚。”</blockquote>' +
        '<ul><li><strong>先给画面</strong>：让读者看见一个瞬间，而不是只听见道理。</li><li><strong>再收语气</strong>：最后一句别太重，留一点呼吸。</li><li><strong>保留你的词</strong>：最像你的那几个字，不要改。</li></ul>' +
        '<p>如果你想，我也可以把它改成更短的一句，适合放在备忘录的开头。</p>' +
        '</div>'
      )
    },
    function (text) {
      return (
        '<div class="pv-assistant-head"><span class="pv-asterisk" aria-hidden="true">✳</span><span>Harness</span><span class="pv-head-dot">·</span><span>' + timeLabel() + '</span></div>' +
        '<div class="pv-md _markdown">' +
        '<h2>让句子慢半拍</h2>' +
        '<p>读到“<strong>' + escapeHtml(text) + '</strong>”的时候，我想到的是：真正让人安心的表达，往往不急着给结论。</p>' +
        '<p>可以先放一个停顿，再让意思落下来：</p>' +
        '<blockquote>“不着急。先坐一会儿，等风把心里的话吹顺了，我们再说。”</blockquote>' +
        '<p>这里有三件小事，让语气更柔和：</p>' +
        '<ul><li>把命令句换成邀请句：<code>“你可以……”</code> 比 <code>“你应该……”</code> 更轻。</li><li>把“但是”换成“同时”，转折就不会像一扇关上的门。</li><li>结尾少解释一句，把余温留给对方。</li></ul>' +
        '</div>'
      )
    },
    function (text) {
      return (
        '<div class="pv-assistant-head"><span class="pv-asterisk" aria-hidden="true">✳</span><span>Harness</span><span class="pv-head-dot">·</span><span>' + timeLabel() + '</span></div>' +
        '<div class="pv-md _markdown">' +
        '<h2>给忙碌留一扇窗</h2>' +
        '<p><em>“' + escapeHtml(text) + '”</em>，这句话可以有两种读法：一种是提醒自己停一停，另一种是允许自己慢一点。</p>' +
        '<blockquote>“给忙碌留一扇窗，不为了逃开，只是让风知道，这里也有人住。”</blockquote>' +
        '<p>如果把它当作一天的开场白，也许可以再补一句：</p>' +
        '<pre><code>今天不赶路。\\n把要紧的事做好，把不紧要的事，交给明天。</code></pre>' +
        '<p>文字不必每次都用力。有时候，轻轻放下，反而更让人记得。</p>' +
        '</div>'
      )
    },
  ]

  function addAssistantReply(userText) {
    var template = REPLY_TEMPLATES[replyIndex % REPLY_TEMPLATES.length]
    replyIndex += 1
    seq += 1
    var wrapper = document.createElement('div')
    wrapper.innerHTML = template(userText).trim()
    var article = document.createElement('article')
    article.className = 'pv-flow-item pv-assistant pv-reply-enter'
    article.setAttribute('data-chat-flow-kind', 'assistant-step')
    article.setAttribute('data-chat-group-part', 'response')
    article.setAttribute('data-chat-flow-key', 'preview-assistant-' + seq)
    while (wrapper.firstChild) article.appendChild(wrapper.firstChild)
    flow.appendChild(article)
    scrollToBottom()
  }

  function sendDraft() {
    var text = String(input.innerText || input.textContent || '').replace(/\u00a0/g, ' ').trim()
    if (!text) return
    input.replaceChildren()
    updateSendState()
    // A small delay mirrors the host round-trip; the observer in the runtime
    // sees the rendered bubble when it actually enters the flow.
    window.setTimeout(function () {
      addUserMessage(text)
      window.setTimeout(function () { addAssistantReply(text) }, 900)
    }, 42)
  }

  function triggerReplay() {
    if (replayLock) return
    replayLock = true
    var sample = REPLAY_LINES[replyIndex % REPLAY_LINES.length]
    input.focus()
    input.textContent = sample
    updateSendState()
    try {
      var range = document.createRange()
      range.selectNodeContents(input)
      range.collapse(false)
      var selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
    } catch (_) { /* noop */ }
    window.setTimeout(function () {
      var event = new KeyboardEvent('keydown', {
        key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true,
      })
      input.dispatchEvent(event)
      replayLock = false
    }, 80)
  }

  input.addEventListener('input', updateSendState)
  input.addEventListener('compositionstart', function () { composing = true })
  input.addEventListener('compositionend', function () { composing = false; updateSendState() })
  input.addEventListener('paste', function (event) {
    var text = event.clipboardData ? event.clipboardData.getData('text/plain') : ''
    if (!text) return
    event.preventDefault()
    document.execCommand('insertText', false, text)
    updateSendState()
  })
  input.addEventListener('keydown', function (event) {
    if (event.key !== 'Enter' || event.shiftKey || composing || event.isComposing) return
    event.preventDefault()
    sendDraft()
  })

  sendButton.addEventListener('click', sendDraft)

  modeButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      var mode = button.getAttribute('data-mode')
      if (mode === 'off') runtime.setPrefs({ enabled: false })
      else runtime.setPrefs({ enabled: true, intensity: mode })
    })
  })

  skinButton.addEventListener('click', function () {
    runtime.setPrefs({ skin: !runtime.getPrefs().skin })
  })

  themeButton.addEventListener('click', function () {
    setDark(!document.body.hasAttribute('data-ds-dark-theme'))
  })

  replayButton.addEventListener('click', triggerReplay)

  runtime.subscribe(syncControls)

  setDark(params.get('theme') === 'dark')
  scrollToBottom()
  updateSendState()
  syncControls()
  runtime.start()

  if (params.get('autoplay') === '1') {
    window.setTimeout(triggerReplay, 650)
  }
})()
