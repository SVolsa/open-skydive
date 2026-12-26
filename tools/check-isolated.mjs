// Exercise the native backend or the opt-in offscreen test mode on Linux.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { _electron } from 'playwright-core'
import { openPractice } from './launch-practice.mjs'

const offscreen = ['win32', 'darwin'].includes(process.platform) || process.env.SKYDIVE_TEST_OFFSCREEN === '1'
const sample = process.env.SKYDIVE_TEST_WAV
const executable = process.env.SKYDIVE_TEST_EXECUTABLE
const home = await mkdtemp(join(tmpdir(), 'isolated-review-'))
let app
try {
  app = await _electron.launch({
    executablePath: executable || createRequire(import.meta.url)('electron'),
    chromiumSandbox: true,
    env: {
      ...Object.fromEntries(
        ['SystemRoot', 'WINDIR', 'ComSpec', 'TEMP', 'TMP', 'TMPDIR']
          .filter((k) => process.env[k])
          .map((k) => [k, process.env[k]]),
      ),
      ...(process.platform === 'win32' ? { USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home } : {}),
      SKYDIVE_TEST_OFFSCREEN: process.env.SKYDIVE_TEST_OFFSCREEN || '',
      SKYDIVE_ASR_DIR: process.env.SKYDIVE_ASR_DIR || '',
      PATH: process.env.PATH,
      HOME: home,
      DISPLAY: process.env.DISPLAY,
      XAUTHORITY: process.env.XAUTHORITY,
      SKYDIVE_XVFB_DIR: process.env.SKYDIVE_XVFB_DIR || '/usr/bin',
      LANG: 'en_US.UTF-8',
    },
    args: [
      ...(sample
        ? ['--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + sample + '%noloop']
        : []),
      ...(process.platform === 'darwin' ? ['--use-mock-keychain'] : []),
      ...(process.env.SKYDIVE_TEST_SCALE
        ? ['--force-device-scale-factor=' + process.env.SKYDIVE_TEST_SCALE]
        : []),
      '--disable-gpu',
      '--lang=en-US',
      '--user-data-dir=' + home,
      ...(executable ? [] : ['.']),
    ],
  })
  const page = await app.firstWindow()
  const errors = []
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  page.setDefaultTimeout(12000)
  const $ = (s) => page.locator('#' + s)
  const shot = async (name) => {
    if (process.env.SKYDIVE_SCREENSHOTS)
      await page.screenshot({ path: join(process.env.SKYDIVE_SCREENSHOTS, name + '.png') })
  }
  await openPractice(page)
  if (process.env.SKYDIVE_TEST_ZH) {
    await page.evaluate(() => localStorage.setItem('language', 'zh'))
    await page.reload()
    await openPractice(page)
  }
  await $('prompt').fill('unsubmitted host text')
  await $('isolateBtn').click()
  await page.evaluate(() => {
    window.events = []
    window.sky.listen((op, data) => {
      if (op === 'isolated') {
        const { image, ...state } = data
        window.events.push(state)
      }
    })
  })
  const checkPages = async (active) => {
    if (!offscreen) return
    const stats = await app.evaluate(async ({ BrowserWindow, session }) => {
      const samples = BrowserWindow.getAllWindows().filter((w) => w.webContents.isOffscreen())
      return Promise.all(
        samples.map(async (win) => {
          const wc = win.webContents
          return {
            hidden: !win.isVisible() && !win.isFocused() && !win.isFocusable(),
            temporary: wc.session !== session.defaultSession && !wc.session.isPersistent(),
            noBridge: await wc.executeJavaScript('!window.sky && !window.require && !window.process'),
          }
        }),
      )
    })
    assert.equal(stats.length, active ? 2 : 0)
    for (const entry of stats) assert.deepEqual(entry, { hidden: true, temporary: true, noBridge: true })
  }
  const next = async (phase) => {
    await page.waitForFunction(() => window.events.length)
    const state = await page.evaluate(() => window.events.shift())
    console.log(state.phase, state.field || '', state.used)
    assert.equal(state.phase, phase)
    if (phase !== 'running') await checkPages(phase === 'review')
    return state
  }
  const approve = async (field) => {
    const state = await next('review')
    assert.equal(state.field, field)
    await $('isoApprove').waitFor({ state: 'visible' })
    if (field === 'save') await shot('review-' + (await $('isoKind').inputValue()))
    await $('isoApprove').click()
    await next('running')
    assert.equal(await page.evaluate((state) => window.sky.call('isolatedApprove', state), state), false)
  }
  await shot('start')
  if (sample) {
    await $('isoVoice').click()
    await page.waitForFunction(() => !document.querySelector('#isoText').disabled, null, { timeout: 70000 })
    if ((await $('isoText').inputValue()) === 'Practical Color Theory')
      throw Error(await $('isoStatus').innerText())
    assert.ok((await $('isoText').inputValue()).length > 0)
    assert.equal(await page.evaluate(() => window.events.length), 0)
    await shot('speech')
    console.log('Real local speech produced an editable title without starting a task')
  }
  await $('isoText').fill('Open Skydive · 课程')
  await $('isoStart').click()
  await approve('evening')
  await approve('title')
  await approve('save')
  assert.deepEqual((await next('done')).draft, { slot: 'evening', title: 'Open Skydive · 课程' })
  await shot('agenda')
  await $('isoKind').selectOption('quotes')
  await $('isoStart').click()
  for (const f of ['vendor', 'total', 'rationale', 'save']) await approve(f)
  assert.equal((await next('done')).draft.total, 387)
  await shot('quotes')
  await $('isoKind').selectOption('agenda')
  await $('isoLimit').fill('3')
  await $('isoStart').click()
  await approve('evening')
  await approve('title')
  await next('limit')
  await $('isoLimit').fill('4')
  await $('isoStart').click()
  await approve('evening')
  await $('isoApprove').waitFor({ state: 'visible' })
  // Hold the next two previews. The old Save image may finish decoding
  // during a new run, but must never arm either approval.
  await $('isoFrame').evaluate((frame) => {
    window.decodes = []
    frame.decode = () => new Promise((resolve) => window.decodes.push(resolve))
  })
  await approve('title')
  const stale = await next('review')
  assert.equal(stale.field, 'save')
  assert.ok(await $('isoApprove').isHidden())
  await $('isoStop').click()
  await next('stopped')
  await shot('stopped')
  await $('isoStart').click()
  assert.equal((await next('review')).field, 'evening')
  await page.evaluate(() => window.decodes.shift()())
  assert.ok(await $('isoApprove').isHidden())
  await page.evaluate(() => window.decodes.shift()())
  await $('isoApprove').waitFor({ state: 'visible' })
  await $('isoApprove').dispatchEvent('click', { detail: 2 })
  assert.ok(await $('isoApprove').isVisible())
  assert.equal(await page.evaluate((state) => window.sky.call('isolatedApprove', state), stale), false)
  await page.keyboard.press('Escape')
  await next('stopped')
  if (offscreen) {
    // Losing a window before approval must stop the run without acting on
    // the host. A fresh run gets an empty, unrelated storage partition.
    await $('isoFrame').evaluate((frame) => {
      delete frame.decode
    })
    await $('isoStart').click()
    await next('review')
    await app.evaluate(async ({ BrowserWindow }) => {
      const sample = BrowserWindow.getAllWindows().find((w) => w.webContents.isOffscreen())
      await sample.webContents.executeJavaScript("localStorage.setItem('priorRun', 'present')")
      sample.destroy()
    })
    assert.equal((await next('failed')).used, 0)
    await $('isoStart').click()
    await next('review')
    const markers = await app.evaluate(async ({ BrowserWindow }) =>
      Promise.all(
        BrowserWindow.getAllWindows()
          .filter((w) => w.webContents.isOffscreen())
          .map((w) => w.webContents.executeJavaScript("localStorage.getItem('priorRun')")),
      ),
    )
    assert.deepEqual(markers, [null, null])
    await $('isoStop').click()
    await next('stopped')
  }
  await $('isoClose').click()
  assert.equal(await $('prompt').inputValue(), 'unsubmitted host text')
  assert.deepEqual(errors, [])
  console.log('Isolated panel OK')
} finally {
  await app?.close()
  await rm(home, { recursive: true, force: true, maxRetries: 5 })
}
