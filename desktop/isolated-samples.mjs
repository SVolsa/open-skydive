// The only input targets are the two fixed sample forms. Both backends
// verify the current field and count submit events independently of storage.
import { nativeImage } from 'electron'
import assert from 'node:assert/strict'
import { width, height } from './isolated-steps.mjs'

const selectors = {
  morning: '#morning',
  evening: '#evening',
  title: 'input[name=title]',
  vendor: 'input[name=vendor]',
  total: 'input[name=total]',
  rationale: 'textarea[name=rationale]',
  save: 'form button',
}

async function screenshot(windows) {
  // Only these two webContents are captured, even if another window exists.
  const bitmap = Buffer.alloc(width * height * 4)
  for (const [i, win] of windows.entries()) {
    const image = await win.webContents.capturePage()
    assert.deepEqual(image.getSize(), { width: width / 2, height })
    // Retina images can have only a 2x representation. Normalize physical
    // pixels before stitching the two halves at the reviewed CSS dimensions.
    const pixels = image.toBitmap()
    const src =
      pixels.length === width * height * 2
        ? pixels
        : nativeImage
            .createFromBuffer(image.toPNG())
            .resize({ width: width / 2, height })
            .toBitmap()
    assert.equal(src.length, width * height * 2)
    const stride = width * 2
    for (let row = 0; row < height; row++)
      src.copy(bitmap, (2 * row + i) * stride, row * stride, (row + 1) * stride)
  }
  return nativeImage.createFromBitmap(bitmap, { width, height }).toJPEG(85).toString('base64')
}

export async function playSamples(task, { open, review, focus }) {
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
    if (used + cost > task.input.limit) return { phase: 'limit', used }
    const box = await bounds(step.field)
    await review({ phase: 'review', index, used, box, image: await screenshot(wins) })
    assert.deepEqual(await snapshot(), expected)
    assert.deepEqual(await bounds(step.field), box)
    const point = { x: Math.floor(box.x - width / 2 + box.width / 2), y: Math.floor(box.y + box.height / 2) }
    // Only the virtual X11 desktop may activate a window. Offscreen pages
    // receive webContents input without ever taking focus on the host.
    if (focus) focus(target)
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
  return { phase: 'done', used, draft, submits, image: await screenshot(wins) }
}
