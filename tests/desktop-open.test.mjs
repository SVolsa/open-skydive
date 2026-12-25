/**
 * [INPUT]: 使用可控窗口样本和模拟时钟。
 * [OUTPUT]: 检查目标解析、连续性、慢启动、末次命中、超时复查、取消和前台复核。
 * [POS]: 独立覆盖结果验证，不调用真实键鼠。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { desktopAppNames, observeDesktopOpen } from '../src/desktop-open.mjs'

const app = { id: '3:4', name: 'WeChat' }
const expected = desktopAppNames('打开微信')
const immediate = async () => {}
const check = (read, names = expected, signal = new AbortController().signal) =>
  observeDesktopOpen(read, '1:2', names, signal, immediate)

test('Only standalone launch goals supply an expected process', () => {
  assert.deepEqual(expected, ['wechat', 'weixin'])
  assert.deepEqual(desktopAppNames('请启动 记事本。'), ['notepad'])
  assert.deepEqual(desktopAppNames('Open Google Chrome'), ['chrome'])
  assert.deepEqual(desktopAppNames('Launch Example.exe'), ['example'])
  assert.deepEqual(desktopAppNames('Abre Calculator'), ['calculatorapp', 'calculator'])
  for (const goal of ['打开微信然后发送消息', 'open foo and click', 'open file.txt', '双击 2,3', 'open folder', 'open Downloads', 'open Documents', 'open https://example.com', null])
    assert.equal(desktopAppNames(goal), undefined)
})

test('A gap or window change restarts confirmation and a stale result fails the final check', async () => {
  const next = { ...app, id: '5:6' }
  const sequence = [null, app, app, null, app, app, next, next, next, next, app]
  const result = await check(() => sequence.shift())
  assert.equal(sequence.length, 2)
  result.recheck()
  assert.throws(() => result.recheck(), /未确认目标应用/)
  assert.equal(JSON.stringify(result), '{}')
})

test('Unchanged, mismatched, inaccessible and unstable windows never confirm a launch', async () => {
  let count = 0
  for (const read of [
    () => ({ ...app, id: '1:2' }),
    () => ({ ...app, name: 'WeChatBackup' }),
    () => { throw Error('private window') },
    () => ++count % 2 === 0 ? app : null,
  ]) await assert.rejects(check(read), /^Error: 已发送双击，未确认目标应用已到前台，请检查屏幕$/)
  assert.equal(count, 25)
  await assert.rejects(observeDesktopOpen(() => app, null, expected, new AbortController().signal, immediate), /未确认/)
})

test('Cancellation ends observation before it can read another window', async () => {
  const controller = new AbortController()
  let reads = 0
  await assert.rejects(observeDesktopOpen(() => { reads++; return app }, '1:2', expected,
    controller.signal, async () => controller.abort(Error('stopped'))), /stopped/)
  assert.equal(reads, 1)
})

test('A literal gesture can report input delivery without declaring success', async () => {
  const result = await check(() => null, null)
  assert.deepEqual(result, { message: '已发送双击，未核实打开的目标' })
})

const desktop = { desktop: true }
function timed(read, signal = new AbortController().signal) {
  let ms = 0
  return observeDesktopOpen(() => read(ms), '1:2', expected, signal, async step => { ms += step })
}

test('A slow launch can finish after the usual deadline only from the reviewed desktop', async () => {
  for (const start of [2300, 2400, 4800, 6200]) {
    let last
    const result = await timed(ms => {
      last = ms
      return ms < start ? desktop : app
    })
    assert.equal(last, start + 200)
    result.recheck()
  }
})

test('A target first seen in either final sample can still finish its three checks', async () => {
  for (const start of [6300, 6400]) {
    let last, reads = 0
    const result = await timed(ms => {
      last = ms
      if (ms < start) return desktop
      reads++
      return app
    })
    assert.equal(last, start + 200)
    assert.equal(reads, 3)
    result.recheck()
    assert.equal(reads, 4)
  }
})

test('Finishing a late match never extends the desktop deadline or follows a replacement window', async () => {
  const other = { ...app, id: '7:8' }
  for (const next of [null, desktop, other, { ...app, name: 'Wrong' }]) {
    let last
    await assert.rejects(timed(ms => {
      last = ms
      return ms < 6400 ? desktop : ms === 6400 ? app : next
    }), /未确认/)
    assert.equal(last, 6500)
  }
  const controller = new AbortController()
  let last
  await assert.rejects(timed(ms => {
    last = ms
    if (ms === 6500) controller.abort(Error('stopped'))
    return ms < 6400 ? desktop : app
  }, controller.signal), /stopped/)
  assert.equal(last, 6500)
})

test('Waiting on the desktop has a bound and cancellation prevents another sample', async () => {
  let last
  assert.deepEqual(await timed(ms => { last = ms; return desktop }), { waiting: true })
  assert.equal(last, 6400)
  const controller = new AbortController()
  await assert.rejects(timed(ms => {
    last = ms
    if (ms === 3100) controller.abort(Error('stopped'))
    return desktop
  }, controller.signal), /stopped/)
  assert.equal(last, 3100)
})

test('Unknown focus, a detour or a disappearing target rules out extra waiting', async () => {
  for (const at of [900, 3300]) {
    for (const interruption of [null, { ...app, name: 'Other' }, app, new Error('lost')]) {
      let last
      await assert.rejects(timed(ms => {
        last = ms
        if (ms !== at) return ms < 4800 ? desktop : app
        if (interruption instanceof Error) throw interruption
        return interruption
      }), /未确认/)
      assert.equal(last, Math.max(2400, at + (interruption === app ? 100 : 0)))
    }
  }
})
