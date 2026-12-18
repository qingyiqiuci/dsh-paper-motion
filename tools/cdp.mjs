// Tiny zero-dependency Chrome DevTools Protocol harness used to verify Paper
// Motion in headless Chrome (screenshots + in-page evaluation). Not shipped to DSH.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const CHROME_CANDIDATES = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
]

export function findChrome() {
  for (const candidate of CHROME_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate
  }
  throw new Error('no Chromium browser found')
}

export async function launch({ width = 1440, height = 940, port = 9333 } = {}) {
  const chrome = findChrome()
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dshm-cdp-'))
  const child = spawn(chrome, [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--remote-debugging-port=' + port,
    '--user-data-dir=' + profile,
    '--window-size=' + width + ',' + height,
    'about:blank',
  ], { stdio: 'ignore' })

  const base = 'http://127.0.0.1:' + port
  let version = null
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const response = await fetch(base + '/json/version')
      if (response.ok) { version = await response.json(); break }
    } catch { /* not ready */ }
    await delay(80)
  }
  if (!version) throw new Error('Chrome remote debugging did not start')

  const targets = await (await fetch(base + '/json/list')).json()
  const page = targets.find((target) => target.type === 'page')
  if (!page) throw new Error('no page target')
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })

  let nextId = 1
  const pending = new Map()
  const listeners = new Map()
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data))
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id)
      pending.delete(message.id)
      if (message.error) reject(new Error(message.error.message || JSON.stringify(message.error)))
      else resolve(message.result)
      return
    }
    if (message.method && listeners.has(message.method)) {
      for (const listener of listeners.get(message.method)) listener(message.params)
    }
  })

  function send(method, params = {}) {
    const id = nextId++
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      socket.send(JSON.stringify({ id, method, params }))
    })
  }
  function once(method) {
    return new Promise((resolve) => {
      const list = listeners.get(method) || []
      const wrapped = (params) => {
        listeners.set(method, (listeners.get(method) || []).filter((fn) => fn !== wrapped))
        resolve(params)
      }
      list.push(wrapped)
      listeners.set(method, list)
    })
  }
  async function evaluate(expression, awaitPromise = true) {
    const result = await send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true })
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'evaluation failed')
    }
    return result.result.value
  }
  async function screenshot(file) {
    const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, Buffer.from(result.data, 'base64'))
    return file
  }
  async function navigate(url) {
    const loaded = once('Page.loadEventFired')
    await send('Page.navigate', { url })
    await loaded
    await send('Runtime.evaluate', { expression: 'new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))', awaitPromise: true })
  }
  async function close() {
    try { socket.close() } catch { /* noop */ }
    try { child.kill() } catch { /* noop */ }
    await delay(150)
    try { fs.rmSync(profile, { recursive: true, force: true }) } catch { /* noop */ }
  }

  await send('Page.enable')
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', {
    width, height, deviceScaleFactor: 1, mobile: false,
    screenWidth: width, screenHeight: height,
  })
  return { send, evaluate, screenshot, navigate, close, once }
}

export function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

if (import.meta.url === `file:///${process.argv[1]?.replace(/\\/g, '/')}`) {
  const [url, out, waitMs = '800'] = process.argv.slice(2)
  const cdp = await launch()
  try {
    await cdp.navigate(url)
    await delay(Number(waitMs))
    if (out) console.log('screenshot', await cdp.screenshot(out))
    console.log('state', await cdp.evaluate('window.__DSH_MOTION__ ? window.__DSH_MOTION__.getState() : null'))
  } finally {
    await cdp.close()
  }
}
