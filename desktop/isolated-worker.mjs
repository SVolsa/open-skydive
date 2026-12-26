// Dedicated Electron entry inside Bubblewrap. No preload, host IPC or model credentials.
import { app, BrowserWindow, session } from 'electron'
import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { createInterface } from 'node:readline'
import { workflow, width, height } from './isolated-steps.mjs'
import { playSamples } from './isolated-samples.mjs'

const root = '/runtime/resources/app'
const lines = createInterface({ input: process.stdin, terminal: false })[Symbol.asyncIterator]()
async function receive() {
  const { value, done } = await lines.next()
  assert.ok(!done && value.length < 2048)
  return JSON.parse(value)
}
async function send(message) {
  await new Promise((resolve, reject) =>
    process.stdout.write(JSON.stringify(message) + '\n', (error) => (error ? reject(error) : resolve())),
  )
}
async function open(file, x) {
  const win = new BrowserWindow({
    x,
    y: 0,
    width: width / 2,
    height,
    frame: false,
    show: false,
    resizable: false,
    webPreferences: {
      sandbox: true,
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
    },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.on('render-process-gone', () => app.exit(2))
  await win.loadFile(root + '/fixtures/' + file + '.html')
  win.show()
  return win
}
async function run() {
  assert.equal(process.cwd(), root)
  assert.equal(process.env.DISPLAY, ':99')
  assert.equal(process.env.HOME, '/tmp/home')
  assert.ok(!existsSync('/home') && !existsSync('/workspace'))
  assert.ok(
    !Object.values(networkInterfaces())
      .flat()
      .some((i) => !i.internal),
  )
  const task = workflow(await receive())
  await app.whenReady()
  const ses = session.defaultSession
  ses.setPermissionRequestHandler((_wc, _permission, respond) => respond(false))
  ses.setPermissionCheckHandler(() => false)
  ses.webRequest.onBeforeRequest((details, cb) =>
    cb({ cancel: !details.url.startsWith('file://' + root + '/fixtures/') }),
  )
  const result = await playSamples(task, {
    open,
    async review(msg) {
      await send(msg)
      assert.deepEqual(await receive(), { approve: msg.index })
    },
    focus(target) {
      target.focus()
      target.webContents.focus()
      assert.ok(target.webContents.isFocused())
    },
  })
  await send(result)
}
run().then(
  () => app.exit(0),
  (error) => {
    console.error(error)
    app.exit(2)
  },
)
