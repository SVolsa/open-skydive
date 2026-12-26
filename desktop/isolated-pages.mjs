// Windows and macOS use sandboxed offscreen renderers, not an OS desktop.
// No host input driver, screen capture, preload or persisted browser profile.
import { BrowserWindow, session } from 'electron'
import { randomUUID } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { width, height } from './isolated-steps.mjs'
import { playSamples } from './isolated-samples.mjs'

const root = fileURLToPath(new URL('../tools/fixtures/', import.meta.url))

export async function runIsolatedPages(task, { review, signal }) {
  signal.throwIfAborted()
  const ses = session.fromPartition('isolated-' + randomUUID(), { cache: false })
  const pages = task.input.kind === 'agenda' ? ['schedule', 'studio'] : ['quotes', 'decision']
  const url = (name) => pathToFileURL(join(root, name)).href
  const documents = new Set(pages.map((name) => url(name + '.html')))
  const handler = url(pages[1] + '.js')
  const windows = []
  const interrupted = Promise.withResolvers()
  const fail = () => interrupted.reject(Error('Sample window closed'))
  const denyDownload = (event) => event.preventDefault()

  async function open(name) {
    signal.throwIfAborted()
    if (!pages.includes(name)) throw Error('Unknown sample')
    const win = new BrowserWindow({
      width: width / 2,
      height,
      minWidth: width / 2,
      minHeight: height,
      show: false,
      focusable: false,
      frame: false,
      useContentSize: true,
      skipTaskbar: true,
      enableLargerThanScreen: true,
      webPreferences: {
        session: ses,
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
        offscreen: true,
        backgroundThrottling: false,
        spellcheck: false,
      },
    })
    windows.push(win)
    const wc = win.webContents
    win.once('closed', fail)
    wc.once('render-process-gone', fail)
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-navigate', (event) => event.preventDefault())
    wc.on('will-attach-webview', (event) => event.preventDefault())
    // Some scaled displays constrain the initial window to the work area.
    win.setContentSize(width / 2, height)
    await wc.loadURL(url(name + '.html'))
    signal.throwIfAborted()
    if (win.isVisible() || win.isFocused()) throw Error('Expected an offscreen sample')
    return win
  }

  ses.setPermissionCheckHandler(() => false)
  ses.setPermissionRequestHandler((_wc, _permission, reply) => reply(false))
  ses.setDevicePermissionHandler(() => false)
  ses.on('will-download', denyDownload)
  ses.webRequest.onBeforeRequest(({ method, resourceType, url }, reply) => {
    const allowed =
      (resourceType === 'mainFrame' && documents.has(url)) || (resourceType === 'script' && url === handler)
    reply({ cancel: method !== 'GET' || !allowed })
  })
  signal.addEventListener('abort', fail, { once: true })
  try {
    return await Promise.race([playSamples(task, { open, review }), interrupted.promise])
  } finally {
    signal.removeEventListener('abort', fail)
    for (const win of windows) {
      win.off('closed', fail)
      if (!win.isDestroyed()) win.destroy()
    }
    ses.webRequest.onBeforeRequest(null)
    ses.off('will-download', denyDownload)
    await ses.clearStorageData()
  }
}
