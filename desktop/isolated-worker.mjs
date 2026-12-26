// Dedicated Electron entry inside Bubblewrap. No preload, host IPC or model credentials.
import { app, BrowserWindow, nativeImage, session } from 'electron'
import { strict as assert } from 'node:assert'
import { existsSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { createInterface } from 'node:readline'
import { workflow, width, height } from './isolated-steps.mjs'

const root = '/runtime/resources/app'
const selectors = {
  morning: '#morning',
  evening: '#evening',
  title: 'input[name=title]',
  vendor: 'input[name=vendor]',
  total: 'input[name=total]',
  rationale: 'textarea[name=rationale]',
  save: 'form button',
}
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
async function screenshot(windows) {
  // Only these two webContents are captured, even if another window exists.
  const bitmap = Buffer.alloc(width * height * 4)
  for (const [i, win] of windows.entries()) {
    const image = await win.webContents.capturePage()
    assert.deepEqual(image.getSize(), { width: width / 2, height })
    const src = image.toBitmap()
    const stride = width * 2
    for (let row = 0; row < height; row++)
      src.copy(bitmap, (2 * row + i) * stride, row * stride, (row + 1) * stride)
  }
  return nativeImage.createFromBitmap(bitmap, { width, height }).toJPEG(85).toString('base64')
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
  const agenda = task.input.kind === 'agenda'
  const source = await open(agenda ? 'schedule' : 'quotes', 0)
  const target = await open(agenda ? 'studio' : 'decision', width / 2)
  const wins = [source, target]
  const wc = target.webContents
  const read = (code) => wc.executeJavaScript(code)
  await read(
    `window.submissions=0;document.querySelector('form').addEventListener('submit',()=>window.submissions++,true);void 0`,
  )
  const snapshot = () =>
    read(
      `({submits:window.submissions,draft:JSON.parse(localStorage.getItem('${agenda ? 'agenda' : 'savedDraft'}')),values:Object.fromEntries(new FormData(document.querySelector('form'))),slot:document.querySelector('[aria-pressed=true]')?.id || null})`,
    )
  const bounds = (field) =>
    read(`(()=>{const el=document.querySelector('${selectors[field]}'), b=el.getBoundingClientRect()
    if (el.disabled||document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)!==el) throw Error('inactive')
    return {x:b.x+innerWidth,y:b.y,width:b.width,height:b.height}})()`)
  const expected = {
    slot: null,
    values: agenda ? { title: '' } : { vendor: '', total: '', rationale: '' },
    draft: null,
    submits: 0,
  }
  let used = 0
  for (const [index, step] of task.steps.entries()) {
    assert.deepEqual(await snapshot(), expected)
    const cost = step.text ? 2 : 1
    if (used + cost > task.input.limit) return send({ phase: 'limit', used })
    const box = await bounds(step.field)
    await send({ phase: 'review', index, used, box, image: await screenshot(wins) })
    assert.deepEqual(await receive(), { approve: index })
    assert.deepEqual(await snapshot(), expected)
    assert.deepEqual(await bounds(step.field), box)
    const point = { x: Math.floor(box.x - width / 2 + box.width / 2), y: Math.floor(box.y + box.height / 2) }
    target.focus()
    wc.focus()
    assert.ok(wc.isFocused())
    // Electron queues input asynchronously. Observe one trusted click on the
    // exact field before reading focus. A missing acknowledgement never retries.
    await read(`window.clickAck = new Promise(resolve=>{
      const timer=setTimeout(()=>resolve(false),2000)
      addEventListener('click', event=>{
        clearTimeout(timer)
        resolve(event.isTrusted && event.target===document.querySelector('${selectors[step.field]}'))
      },{once:true,capture:true})
    }); void 0`)
    for (const type of ['mouseDown', 'mouseUp'])
      wc.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 })
    assert.ok(await read('window.clickAck'))
    if (step.text) {
      assert.ok(await read(`document.activeElement === document.querySelector('${selectors[step.field]}')`))
      await wc.insertText(step.text)
      expected.values[step.field] = step.text
    } else if (step.field === 'save') {
      expected.draft = task.draft
      expected.submits = 1
    } else expected.slot = step.field
    used += cost
    await read('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))')
    assert.deepEqual(await snapshot(), expected)
  }
  const { draft, submits } = await snapshot()
  assert.equal(submits, 1)
  assert.deepEqual(draft, task.draft)
  await send({ phase: 'done', used, draft, submits, image: await screenshot(wins) })
}
run().then(
  () => app.exit(0),
  (error) => {
    console.error(error)
    app.exit(2)
  },
)
