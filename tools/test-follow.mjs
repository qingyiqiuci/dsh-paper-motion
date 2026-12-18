import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { launch, delay } from './cdp.mjs'

// Regression harness for DSH's ScrollFollow / ChatReading state machine and
// the streaming reading-line pin.
//
// DSH samples scroller.scrollTop up to 500ms after a movedByReader scroll and
// drops followingTail when that sample trails the live floor by >25px. While
// an answer streams, the runtime therefore exposes the intended floor through
// scrollTop (so DSH never detaches) while real pixels ease to and then stay at
// the answer's 1/3 reading line. At completion no second jump is needed.
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const harness = pathToFileURL(path.join(__dirname, 'follow-harness.html')).href
const c = await launch({ width: 1440, height: 940 })
const snap = () => c.evaluate('window.__followState()')

try {
  await c.navigate(harness)
  await delay(250)
  const initial = await snap()
  assert.equal(initial.following, true, 'follower did not start following')
  assert.equal(initial.chunks, 0)

  // Compress DSH's 500ms sample window to 80ms so it would land while an eased
  // glide is in flight if the runtime exposed raw intermediate pixels.
  await c.evaluate(`window.__setSampleMs(80)`)
  await c.evaluate(`(function () {
    var n = 0
    var timer = setInterval(function () {
      window.__streamChunk('第 ' + (++n) + ' 条：这是流式回答中的一段内容，用来连续推进会话高度，验证 DSH 自动跟随不会中途停住。')
      if (n >= 14) clearInterval(timer)
    }, 90)
  })()`)
  for (let i = 0; i < 80; i++) {
    if ((await snap()).chunks >= 14) break
    await delay(80)
  }
  await delay(900)
  const mid = await snap()
  assert.equal(mid.chunks, 14)
  assert.equal(mid.following, true, 'DSH detached from tail following mid-stream: ' + JSON.stringify(mid.samples.filter(s => !s.following)))
  assert.equal(mid.detachedAt, null, 'sample tick marked the reader as having scrolled away')
  assert.equal(mid.followedChunks, 14, 'not every streamed chunk was followed: ' + mid.followedChunks)
  assert(mid.samples.some(s => s.hold), 'tail-follow glide never held the virtual floor')
  assert.equal(mid.turnFocus.streamPin.active, true, 'streaming answer was not pinned')
  const readingLine = mid.readingH / 3
  assert(Math.abs(mid.answerTopRel - readingLine) <= 4, 'answer top is not pinned at 1/3: ' + mid.answerTopRel + ' vs ' + readingLine)
  assert(Math.abs(mid.raw - mid.turnFocus.streamPin.target) <= 5, 'real pixels did not settle on the pin target: ' + mid.raw + ' vs ' + mid.turnFocus.streamPin.target)
  assert(mid.raw < mid.floor - 30, 'streaming viewport followed the bottom instead of pinning: raw=' + mid.raw + ' floor=' + mid.floor)
  assert(Math.abs(mid.top - mid.floor) <= 1.5, 'DSH did not read the intended floor while pinned: ' + mid.top + ' vs ' + mid.floor)
  assert.equal(mid.hold, true, 'virtual floor hold was dropped while still streaming')
  console.log('STREAM-PIN', JSON.stringify({
    chunks: mid.chunks,
    followedChunks: mid.followedChunks,
    following: mid.following,
    answerTopRel: mid.answerTopRel,
    readingLine: Math.round(readingLine * 10) / 10,
    rawPinned: mid.raw,
    floor: mid.floor,
    virtualTop: mid.top,
    hold: mid.hold,
  }))

  // Appending more answer text must grow the floor (and DSH's perceived
  // bottom) while the real viewport and the answer's top edge stay put.
  const before = await snap()
  await c.evaluate(`window.__streamChunk('第 15 条：这是额外追加的一段较长内容，用于验证会话底部继续增长时，回答开头仍然稳定停在阅读线上，而不是被底部跟随拉走。'.repeat(2))`)
  await delay(400)
  const after = await snap()
  assert(after.floor > before.floor + 20, 'extra chunk did not grow the scrollable floor')
  assert(Math.abs(after.raw - before.raw) <= 2.5, 'pinned viewport moved as the answer grew: ' + before.raw + ' -> ' + after.raw)
  assert(Math.abs(after.answerTopRel - before.answerTopRel) <= 2, 'answer top drifted while growing: ' + before.answerTopRel + ' -> ' + after.answerTopRel)
  assert.equal(after.hold, true)
  assert(Math.abs(after.top - after.floor) <= 1.5, 'DSH floor readback broke on growth')
  console.log('STREAM-PIN-GROWTH', JSON.stringify({
    floorBefore: before.floor,
    floorAfter: after.floor,
    rawBefore: before.raw,
    rawAfter: after.raw,
    answerTopBefore: before.answerTopRel,
    answerTopAfter: after.answerTopRel,
    virtualTopAfter: after.top,
  }))

  // Completion hands off with the answer already on the reading line: no
  // second glide, the virtual hold is released, and DSH is told it is no
  // longer at the bottom (so later resizes cannot yank the finished answer).
  await c.evaluate('window.__completeStream()')
  let done = null
  for (let i = 0; i < 80; i++) {
    await delay(70)
    const s = await snap()
    if (s.turnFocus.doneForRun && s.turnFocus.lastResult && !s.turnFocus.focusing && (!s.glide || !s.glide.glide)) {
      done = s
      break
    }
  }
  assert(done, 'completed turn never settled its reading position')
  await delay(300)
  done = await snap()
  assert(done.turnFocus.lastResult && (done.turnFocus.lastResult.applied || done.turnFocus.lastResult.reason === 'already-there'), 'completion did not keep the reading position: ' + JSON.stringify(done.turnFocus.lastResult))
  assert(Math.abs(done.raw - after.raw) <= 3, 'completion moved the already-pinned answer: ' + after.raw + ' -> ' + done.raw)
  assert(Math.abs(done.answerTopRel - readingLine) <= 4, 'completed answer top off the reading line: ' + done.answerTopRel)
  assert.equal(done.hold, false, 'virtual hold survived into the completed reading position')
  assert.equal(done.turnFocus.streamPin.active, false, 'stream pin stayed active after completion')
  assert.equal(done.following, false, 'DSH was not told that the completed answer is no longer at the tail')
  console.log('STREAM-PIN-HANDOFF', JSON.stringify({
    result: done.turnFocus.lastResult.reason,
    target: done.turnFocus.lastResult.targetTop,
    rawBefore: after.raw,
    rawFinal: done.raw,
    answerTopRel: done.answerTopRel,
    hold: done.hold,
    following: done.following,
  }))

  // Goal-driven automatic next round (no composer send, new data-chat-turn):
  // process rows first follow the newest output, then the new answer pins to
  // the same 1/3 line. The old answer must not stay pinned while round 2 runs.
  await c.evaluate('window.__goalRoundStart()')
  await delay(800)
  const round = await snap()
  assert.equal(round.turnFocus.running, true, 'goal round did not re-enter running state')
  assert.equal(round.turnFocus.streamPin.active, false, 'previous answer stayed pinned during the new goal round process')
  assert.equal(round.following, true, 'goal round did not resume following the new process output')
  assert(Math.abs(round.raw - round.floor) <= 2.5, 'goal round process did not follow to the bottom: ' + round.raw + ' vs ' + round.floor)
  await c.evaluate('window.__goalAnswerStart()')
  await c.evaluate(`(function () {
    var n = 0
    var timer = setInterval(function () {
      window.__streamChunk('第 ' + (n + 2) + ' 条：goal 下一轮继续流式输出，用来验证开头固定在 1/3 阅读线，而底部高度继续增长。')
      if (++n >= 10) clearInterval(timer)
    }, 80)
  })()`)
  await delay(1900)
  const pinned2 = await snap()
  assert.equal(pinned2.turnFocus.running, true)
  assert.equal(pinned2.turnFocus.streamPin.active, true, 'goal round answer was not pinned')
  assert.equal(pinned2.turnFocus.streamPin.turn, '4', 'goal round pinned the wrong answer turn: ' + pinned2.turnFocus.streamPin.turn)
  assert(Math.abs(pinned2.answerTopRel - readingLine) <= 4, 'goal round answer top off reading line: ' + pinned2.answerTopRel)
  assert(Math.abs(pinned2.raw - pinned2.turnFocus.streamPin.target) <= 5, 'goal round real pixels off pin target')
  assert(pinned2.raw < pinned2.floor - 20, 'goal round answer followed bottom instead of pinning')
  const beforeGoalChunk = pinned2
  await c.evaluate(`window.__streamChunk('第 2 条：goal 下一轮继续流式输出，用来验证回答开头固定在阅读线，而底部高度继续增长。'.repeat(2))`)
  await delay(400)
  const afterGoalChunk = await snap()
  assert(afterGoalChunk.floor > beforeGoalChunk.floor + 20)
  assert(Math.abs(afterGoalChunk.raw - beforeGoalChunk.raw) <= 2.5, 'goal round pinned viewport moved during growth')
  assert(Math.abs(afterGoalChunk.answerTopRel - beforeGoalChunk.answerTopRel) <= 2, 'goal round answer top drifted')
  console.log('GOAL-ROUND-PIN', JSON.stringify({
    processRaw: round.raw,
    processFloor: round.floor,
    answerTurn: pinned2.turnFocus.streamPin.turn,
    answerTopRel: pinned2.answerTopRel,
    rawPinned: pinned2.raw,
    floorBefore: beforeGoalChunk.floor,
    floorAfter: afterGoalChunk.floor,
    rawAfter: afterGoalChunk.raw,
  }))
  await c.evaluate('window.__completeStream()')
  let goalDone = null
  for (let i = 0; i < 80; i++) {
    await delay(70)
    const s = await snap()
    if (s.turnFocus.doneForRun && s.turnFocus.lastResult && !s.turnFocus.focusing && (!s.glide || !s.glide.glide)) {
      goalDone = s
      break
    }
  }
  assert(goalDone, 'goal round completion never settled')
  await delay(300)
  goalDone = await snap()
  assert(Math.abs(goalDone.raw - afterGoalChunk.raw) <= 3, 'goal completion moved an already-pinned answer')
  assert(Math.abs(goalDone.answerTopRel - readingLine) <= 4, 'goal completed answer top off reading line')
  assert.equal(goalDone.hold, false)
  assert.equal(goalDone.turnFocus.streamPin.active, false)
  assert.equal(goalDone.following, false)
  console.log('GOAL-ROUND-HANDOFF', JSON.stringify({
    result: goalDone.turnFocus.lastResult.reason,
    rawFinal: goalDone.raw,
    answerTopRel: goalDone.answerTopRel,
    hold: goalDone.hold,
    following: goalDone.following,
  }))

  // Wheel scope: wheeling a side panel outside the conversation or a nested
  // scrollable inside a code block must not cancel the conversation pin.
  await c.navigate(harness)
  await delay(250)
  await c.evaluate(`(function () {
    var n = 0
    var timer = setInterval(function () {
      window.__streamChunk('第 ' + (++n) + ' 条：用于验证滚轮作用域，只有滚动对话本身才接管。'.repeat(2))
      if (n >= 12) clearInterval(timer)
    }, 80)
  })()`)
  await delay(1500)
  await c.evaluate(`document.getElementById('toBottom').dispatchEvent(new WheelEvent('wheel', { deltaY: -40, bubbles: true, cancelable: true }))`)
  await delay(150)
  const outsideWheel = await snap()
  assert.equal(outsideWheel.turnFocus.userDetached, false, 'wheel outside conversation was treated as takeover')
  assert.equal(outsideWheel.turnFocus.streamPin.active, true, 'wheel outside conversation cancelled stream pin')
  assert.equal(outsideWheel.hold, true)
  await c.evaluate(`(function () {
    var box = document.createElement('div')
    box.id = 'nestedScroll'
    box.style.cssText = 'height:44px;overflow-y:auto;border:1px solid #ddd;'
    box.innerHTML = '<div style="height:180px">code</div>'
    document.querySelector('.answer').appendChild(box)
    box.scrollTop = 30
    box.dispatchEvent(new WheelEvent('wheel', { deltaY: -12, bubbles: true, cancelable: true }))
  })()`)
  await delay(150)
  const nestedWheel = await snap()
  assert.equal(nestedWheel.turnFocus.userDetached, false, 'wheel consumed by nested code block cancelled pin')
  assert.equal(nestedWheel.turnFocus.streamPin.active, true, 'nested scroll cancelled stream pin')
  assert.equal(nestedWheel.hold, true)
  console.log('WHEEL-SCOPE', JSON.stringify({
    outsideDetached: outsideWheel.turnFocus.userDetached,
    outsidePin: outsideWheel.turnFocus.streamPin.active,
    nestedDetached: nestedWheel.turnFocus.userDetached,
    nestedPin: nestedWheel.turnFocus.streamPin.active,
  }))
  const beforeComposer = await snap()
  await c.evaluate(`(function () {
    var ed = document.getElementById('editor')
    ed.focus()
    ed.innerHTML = '<p>第一行</p><p>第二行</p>'
    ed.dispatchEvent(new Event('input', { bubbles: true }))
  })()`)
  await delay(450)
  const afterComposer = await snap()
  assert(Math.abs(afterComposer.raw - beforeComposer.raw) <= 2.5, 'composer newline moved a pinned answer: ' + beforeComposer.raw + ' -> ' + afterComposer.raw)
  assert.equal(afterComposer.turnFocus.streamPin.active, true)
  console.log('COMPOSER-NEWLINE', JSON.stringify({
    rawBefore: beforeComposer.raw,
    rawAfter: afterComposer.raw,
    pinActive: afterComposer.turnFocus.streamPin.active,
  }))

  // Reader takeover during streaming: a wheel/touch scroll must win even if
  // DSH keeps trying to tail-follow on later chunks and at completion.
  await c.navigate(harness)
  await delay(250)
  await c.evaluate(`window.__setSampleMs(80)`)
  await c.evaluate(`(function () {
    var n = 0
    var timer = setInterval(function () {
      window.__streamChunk('第 ' + (++n) + ' 条：用于验证用户滚轮后，流式追加与完成收尾都不能把视口拉回底部。'.repeat(2))
      if (n >= 12) clearInterval(timer)
    }, 80)
  })()`)
  await delay(1500)
  const wheelBefore = await snap()
  assert(Math.abs(wheelBefore.answerTopRel - wheelBefore.readingH / 3) <= 4, 'wheel test did not reach reading line first')
  const userTargetRaw = Math.max(0, wheelBefore.raw - 145)
  await c.evaluate(`(function () {
    document.getElementById('flow').dispatchEvent(new WheelEvent('wheel', { deltaY: -145, bubbles: true, cancelable: true }))
    var s = document.getElementById('scroller')
    var d = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
    d.set.call(s, ${userTargetRaw})
    s.dispatchEvent(new Event('scroll'))
    window.__streamChunk('第 13 条：用户滚轮之后 DSH 仍继续流式追加的一段内容，插件必须保持用户当前阅读位置。')
    // A direct DSH-style follow write that lands while the reader is detached.
    s.scrollTop = s.scrollHeight
  })()`)
  await delay(450)
  const wheelAfter = await snap()
  assert.equal(wheelAfter.turnFocus.userDetached, true, 'wheel did not mark the reader as detached')
  assert.equal(wheelAfter.turnFocus.streamPin.active, false, 'stream pin stayed active after wheel')
  assert.equal(wheelAfter.hold, false, 'virtual floor hold survived wheel takeover')
  assert(Math.abs(wheelAfter.raw - userTargetRaw) <= 3, 'DSH tail-follow yanked the wheeled viewport: ' + wheelAfter.raw + ' expected ' + userTargetRaw)
  assert(wheelAfter.raw < wheelAfter.floor - 100, 'viewport jumped back to the tail after wheel')
  await c.evaluate('window.__completeStream()')
  await delay(900)
  const wheelDone = await snap()
  assert.equal(wheelDone.turnFocus.userDetached, true)
  assert.equal(wheelDone.turnFocus.lastResult, null, 'completion focus ran despite wheel takeover')
  assert(Math.abs(wheelDone.raw - userTargetRaw) <= 3, 'completion yanked the wheeled viewport: ' + wheelDone.raw + ' expected ' + userTargetRaw)
  assert.equal(wheelDone.hold, false)
  console.log('USER-WHEEL-TAKEOVER', JSON.stringify({
    rawBefore: wheelBefore.raw,
    userTargetRaw,
    rawAfterChunkAndTailWrite: wheelAfter.raw,
    rawAfterComplete: wheelDone.raw,
    userDetached: wheelDone.turnFocus.userDetached,
    lastResult: wheelDone.turnFocus.lastResult,
  }))

  // The DSH "回到底部" button must work after wheel takeover: its
  // reading.followTail() write must not be swallowed by the detached guard.
  await c.evaluate(`document.getElementById('toBottom').click()`)
  await delay(800)
  const returned = await snap()
  assert.equal(returned.turnFocus.userDetached, false, 'back-to-bottom kept reader detached')
  assert(Math.abs(returned.raw - returned.floor) <= 2.5, 'back-to-bottom did not reach the tail: ' + returned.raw + ' vs ' + returned.floor)
  assert.equal(returned.turnFocus.doneForRun, true, 'back-to-bottom did not settle completion state')
  assert.equal(returned.turnFocus.lastResult, null, 'completion focus ran after back-to-bottom')
  assert.equal(returned.hold, false)
  console.log('RETURN-TO-BOTTOM', JSON.stringify({
    raw: returned.raw,
    floor: returned.floor,
    userDetached: returned.turnFocus.userDetached,
    doneForRun: returned.turnFocus.doneForRun,
    lastResult: returned.turnFocus.lastResult,
  }))

  // Back-to-bottom during streaming: follow the latest output for the rest of
  // this turn (stream pin disabled), and do not jump back on completion.
  await c.navigate(harness)
  await delay(250)
  await c.evaluate(`window.__setSampleMs(80)`)
  await c.evaluate(`(function () {
    var n = 0
    var timer = setInterval(function () {
      window.__streamChunk('第 ' + (++n) + ' 条：用于验证流式期间点击回到底部后恢复跟随最新内容。'.repeat(2))
      if (n >= 12) clearInterval(timer)
    }, 80)
  })()`)
  await delay(1500)
  await c.evaluate(`(function () {
    document.getElementById('flow').dispatchEvent(new WheelEvent('wheel', { deltaY: -130, bubbles: true, cancelable: true }))
    var s = document.getElementById('scroller')
    var d = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
    d.set.call(s, Math.max(0, d.get.call(s) - 120))
    s.dispatchEvent(new Event('scroll'))
    document.getElementById('toBottom').click()
  })()`)
  await delay(650)
  await c.evaluate(`window.__streamChunk('第 13 条：回到最新后继续流式追加的内容，视口应继续跟随到底部，而不是重新固定回答开头。')`)
  await delay(550)
  const followingBottom = await snap()
  assert.equal(followingBottom.turnFocus.pinDisabled, true, 'back-to-bottom did not disable stream pin for this turn')
  assert(Math.abs(followingBottom.raw - followingBottom.floor) <= 2.5, 'streaming back-to-bottom did not follow latest: ' + followingBottom.raw + ' vs ' + followingBottom.floor)
  assert.equal(followingBottom.turnFocus.streamPin.active, false)
  await c.evaluate('window.__completeStream()')
  await delay(850)
  const bottomDone = await snap()
  assert(Math.abs(bottomDone.raw - bottomDone.floor) <= 2.5, 'completion after back-to-bottom jumped away from the tail: ' + bottomDone.raw + ' vs ' + bottomDone.floor)
  assert.equal(bottomDone.turnFocus.lastResult, null, 'completion focus overrode back-to-bottom choice')
  console.log('RETURN-TO-BOTTOM-STREAM', JSON.stringify({
    raw: bottomDone.raw,
    floor: bottomDone.floor,
    pinDisabled: followingBottom.turnFocus.pinDisabled,
    lastResult: bottomDone.turnFocus.lastResult,
  }))

  // Turn-rail navigation during an active stream pin must not be pulled back
  // to the answer reading line by subsequent chunks or completion focus.
  await c.navigate(harness)
  await delay(250)
  await c.evaluate(`window.__setSampleMs(80)`)
  await c.evaluate(`(function () {
    var n = 0
    var timer = setInterval(function () {
      window.__streamChunk('第 ' + (++n) + ' 条：用于验证点击右侧轮次导航后，流式更新不会把视口拉回阅读线。'.repeat(2))
      if (n >= 12) clearInterval(timer)
    }, 80)
  })()`)
  await delay(1500)
  const beforeNav = await snap()
  assert.equal(beforeNav.turnFocus.streamPin.active, true)
  await c.evaluate(`document.getElementById('turnNav').click()`)
  await delay(700)
  const afterNav = await snap()
  assert.equal(afterNav.turnFocus.userDetached, true, 'turn-rail navigation did not detach the stream pin')
  assert.equal(afterNav.turnFocus.streamPin.active, false)
  assert(Math.abs(afterNav.raw - 180) <= 3, 'turn navigation did not land on its target: ' + afterNav.raw)
  await c.evaluate(`(function () {
    window.__streamChunk('第 13 条：轮次跳转之后继续流式输出的内容，不能把视口拉回回答开头。')
    var s = document.getElementById('scroller')
    s.scrollTop = s.scrollHeight
  })()`)
  await delay(450)
  const navAfterChunk = await snap()
  assert(Math.abs(navAfterChunk.raw - 180) <= 3, 'stream pin re-engaged after turn navigation: ' + navAfterChunk.raw)
  await c.evaluate('window.__completeStream()')
  await delay(850)
  const navDone = await snap()
  assert(Math.abs(navDone.raw - 180) <= 3, 'completion focus yanked away from navigated turn: ' + navDone.raw)
  assert.equal(navDone.turnFocus.lastResult, null)
  console.log('TURN-RAIL-NAV', JSON.stringify({
    beforeRaw: beforeNav.raw,
    navigatedRaw: afterNav.raw,
    rawAfterChunk: navAfterChunk.raw,
    rawAfterComplete: navDone.raw,
    userDetached: navDone.turnFocus.userDetached,
    lastResult: navDone.turnFocus.lastResult,
  }))

  // Clicking the newest turn in the rail clamps to the live floor. It must not
  // be swallowed as a stray tail-follow write while the reader is detached.
  await c.navigate(harness)
  await delay(250)
  await c.evaluate(`window.__setSampleMs(80)`)
  await c.evaluate(`(function () {
    var n = 0
    var timer = setInterval(function () {
      window.__streamChunk('第 ' + (++n) + ' 条：用于验证点击最近一轮导航时，即使目标被夹到底部也不能被吞掉。'.repeat(2))
      if (n >= 12) clearInterval(timer)
    }, 80)
  })()`)
  await delay(1500)
  await c.evaluate(`(function () {
    document.getElementById('flow').dispatchEvent(new WheelEvent('wheel', { deltaY: -130, bubbles: true, cancelable: true }))
    var s = document.getElementById('scroller')
    var d = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')
    d.set.call(s, Math.max(0, d.get.call(s) - 140))
    s.dispatchEvent(new Event('scroll'))
  })()`)
  await delay(700)
  const latestDetached = await snap()
  assert.equal(latestDetached.turnFocus.userDetached, true)
  await c.evaluate(`document.getElementById('turnNavLatest').click()`)
  await delay(800)
  const latestNav = await snap()
  assert.equal(latestNav.turnFocus.userDetached, false, 'newest-turn navigation stayed detached')
  assert.equal(latestNav.turnFocus.pinDisabled, true, 'newest-turn navigation did not switch to bottom-follow')
  assert(Math.abs(latestNav.raw - latestNav.floor) <= 2.5, 'newest-turn navigation did not reach the tail: ' + latestNav.raw + ' vs ' + latestNav.floor)
  await c.evaluate(`(function () {
    window.__streamChunk('第 13 条：最近一轮导航后继续流式输出，应继续跟随最新到底部，而不是停在旧位置。')
    var s = document.getElementById('scroller')
    s.scrollTop = s.scrollHeight
  })()`)
  await delay(500)
  const latestChunk = await snap()
  assert(Math.abs(latestChunk.raw - latestChunk.floor) <= 2.5, 'newest-turn navigation did not keep following after more output: ' + latestChunk.raw + ' vs ' + latestChunk.floor)
  await c.evaluate('window.__completeStream()')
  await delay(850)
  const latestDone = await snap()
  assert(Math.abs(latestDone.raw - latestDone.floor) <= 2.5, 'completion moved the view after newest-turn navigation')
  assert.equal(latestDone.turnFocus.lastResult, null)
  console.log('TURN-RAIL-LATEST', JSON.stringify({
    detachedRaw: latestDetached.raw,
    navigatedRaw: latestNav.raw,
    navigatedFloor: latestNav.floor,
    rawAfterChunk: latestChunk.raw,
    chunkFloor: latestChunk.floor,
    rawAfterComplete: latestDone.raw,
    doneFloor: latestDone.floor,
    lastResult: latestDone.turnFocus.lastResult,
  }))
  console.log('FOLLOW OK')
} finally {
  await c.close()
}
