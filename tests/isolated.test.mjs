import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { setImmediate as tick } from 'node:timers/promises'
import { isolatedBackend } from '../desktop/isolated-launch.mjs'
import { createIsolatedController } from '../desktop/isolated-controller.mjs'
import { workflow, checkProposal } from '../desktop/isolated-steps.mjs'

const agenda = { kind: 'agenda', title: 'A short title', slot: 'morning', planner: 'local', limit: 4 }
const box = { x: 800, y: 40, width: 120, height: 90 }
const click = { name: 'click', x: 625, y: 150 }
const review = (index, used) => ({ phase: 'review', index, used, image: 'YQ==', box })
function harness({ plan, timeout } = {}) {
  const events = [],
    children = []
  const host = createIsolatedController({
    notify: (event) => events.push(event),
    timeout,
    planner() {
      assert.ok(plan)
      return plan
    },
    launch() {
      const child = Object.assign(new EventEmitter(), {
        stdin: new PassThrough(),
        stdout: new PassThrough(),
        stderr: new PassThrough(),
        writes: [],
        kills: 0,
        kill(signal) {
          assert.equal(signal, 'SIGKILL')
          this.kills++
          setImmediate(() => this.emit('close', null))
        },
      })
      child.stdin.on('data', (s) => child.writes.push(JSON.parse(s)))
      children.push(child)
      return child
    },
  })
  function start(input = agenda) {
    const id = randomUUID()
    host.start({ ...input, id })
    const child = children.at(-1)
    return {
      id,
      child,
      async send(msg) {
        const line = JSON.stringify(msg) + '\n'
        child.stdout.write(line.slice(0, 10))
        child.stdout.write(line.slice(10))
        await tick()
        await tick()
      },
    }
  }
  return { host, start, events, children, last: () => events.at(-1) }
}
test('limit, title, slot and sample quantity are validated before launch', () => {
  const h = harness()
  for (const bad of [
    { kind: 'other' },
    { slot: 'noon' },
    { limit: 3.5 },
    { limit: 0 },
    { limit: 13 },
    { title: ' ' },
    { title: 't\nx' },
    { title: 'a'.repeat(97) },
    { planner: 'remote' },
    { kind: 'quotes', quantity: 0 },
    { kind: 'quotes', quantity: 9 },
  ]) {
    assert.throws(() => h.start({ ...agenda, ...bad }))
  }
  assert.equal(h.children.length, 0)
  const { child } = h.start({ ...agenda, account: 'ignored', path: '/tmp', argv: ['x'] })
  assert.deepEqual(child.writes, [agenda])
  assert.throws(() => h.start())
  h.host.stop()
})
test('quotes use the fixed fee once and exclude the slower vendor', () => {
  for (let quantity = 1; quantity <= 8; quantity++) {
    const { steps, draft } = workflow({ kind: 'quotes', planner: 'local', limit: 7, quantity })
    assert.deepEqual(
      steps.map((s) => s.field),
      ['vendor', 'total', 'rationale', 'save'],
    )
    assert.equal(draft.vendor, 'Cedar')
    assert.equal(draft.total, 45 * quantity + 27)
  }
})
test('only one matching proposal may target each approved field', () => {
  const step = { field: 'title', text: 'x' },
    type = { name: 'type', text: 'x' }
  assert.ok(checkProposal(step, box, [click, type]))
  for (const actions of [
    [],
    null,
    [click],
    [type, click],
    [click, type, click],
    [{ ...click, x: 0 }, type],
    [{ ...click, y: NaN }, type],
    [click, { name: 'type', text: 'wrong' }],
    [click, { name: 'key', text: 'x' }],
  ]) {
    assert.equal(checkProposal(step, box, actions), false)
  }
  assert.equal(checkProposal({ field: 'save' }, box, [click, click]), false)
})
test('each approval is bound to the pending action and run, including after restart', async () => {
  const h = harness()
  const first = h.start()
  await first.send(review(0, 0))
  const stale = h.last()
  assert.equal(h.host.approve({ ...stale, id: randomUUID() }), false)
  assert.equal(h.host.approve(stale), true)
  assert.equal(h.host.approve(stale), false)
  h.host.stop(first.id)
  await tick()
  assert.equal(h.last().phase, 'stopped')
  assert.equal(first.child.writes.length, 2)
  const restart = h.start()
  await restart.send(review(0, 0))
  assert.equal(h.host.approve({ ...stale, id: restart.id }), false)
  h.host.stop(first.id)
  assert.equal(restart.child.kills, 0)
  assert.equal(restart.child.writes.length, 1)
  h.host.stop()
})
test('a three-action limit cannot approve Save even if the child asks', async () => {
  const h = harness(),
    run = h.start({ ...agenda, limit: 3 })
  for (const [i, used] of [
    [0, 0],
    [1, 1],
  ]) {
    await run.send(review(i, used))
    assert.ok(h.host.approve(h.last()))
  }
  await run.send(review(2, 3))
  assert.equal(h.last().phase, 'limit')
  assert.equal(run.child.writes.length, 3)
})
test('a result needs a matching draft, one submit and a clean exit', async () => {
  for (const variant of ['normal', 'duplicate', 'wrong', 'crash', 'no-verification', 'stop', 'trailing']) {
    const h = harness(),
      run = h.start()
    for (const [i, used] of [
      [0, 0],
      [1, 1],
      [2, 3],
    ]) {
      await run.send(review(i, used))
      assert.ok(h.host.approve(h.last()))
    }
    const draft = workflow(agenda).draft
    if (variant === 'wrong') draft.title = 'oops'
    if (variant === 'stop') {
      h.host.stop()
      await tick()
    } else {
      if (variant !== 'no-verification')
        await run.send({
          phase: 'done',
          used: 4,
          draft,
          submits: variant === 'duplicate' ? 2 : 1,
          image: 'YQ==',
        })
      if (variant === 'trailing') await run.send(review(0, 0))
      run.child.emit('close', variant === 'crash' ? 1 : 0)
    }
    assert.equal(h.last().phase, variant === 'normal' ? 'done' : 'unknown', variant)
    assert.equal(run.child.writes.length, 4)
  }
})
test('an unexpected worker message cannot approve or re-run anything', async () => {
  for (const msg of [
    null,
    { phase: 'done' },
    review(1, 0),
    review(0, 1),
    { ...review(0, 0), box: { ...box, x: 0 } },
    { ...review(0, 0), image: '!' },
  ]) {
    const h = harness(),
      run = h.start()
    await run.send(msg)
    assert.equal(h.last().phase, 'failed')
    assert.equal(run.child.writes.length, 1)
  }
})
test('stopping while a model plans aborts the request and drops its late answer', async () => {
  let finish, signal
  const h = harness({
    plan: (_task, _image, s) => {
      signal = s
      return new Promise((r) => (finish = r))
    },
  })
  const run = h.start({ ...agenda, planner: 'codex' })
  await run.send(review(0, 0))
  assert.equal(h.last().phase, 'planning')
  h.host.stop()
  assert.ok(signal.aborted)
  finish([click])
  await tick()
  assert.equal(h.last().phase, 'stopped')
  assert.equal(run.child.writes.length, 1)
})
test('a model error or mismatch never falls back to local approval', async () => {
  for (const phase of ['mismatch', 'modelError']) {
    const h = harness({
      plan: () => {
        if (phase === 'mismatch') return [{ name: 'key' }]
        throw Error('provider failed')
      },
    })
    const run = h.start({ ...agenda, planner: 'codex' })
    await run.send(review(0, 0))
    assert.equal(h.last().phase, phase)
    assert.equal(run.child.writes.length, 1)
  }
})
test('model proposals still require user reviews and only fixed approvals reach the worker', async () => {
  let index = 0
  const h = harness({
    plan: async (task, image) => {
      assert.match(image, /^data:image\/jpeg;base64,/)
      assert.ok(task.goal.includes(['morning', 'title', 'save'][index]))
      return index++ === 1 ? [click, { name: 'type', text: agenda.title }] : [click]
    },
  })
  const run = h.start({ ...agenda, planner: 'codex' })
  for (const [i, used] of [
    [0, 0],
    [1, 1],
    [2, 3],
  ]) {
    await run.send(review(i, used))
    assert.equal(h.last().phase, 'review')
    assert.equal(run.child.writes.length, i + 1)
    h.host.approve(h.last())
    assert.deepEqual(run.child.writes.at(-1), { approve: i })
  }
  await run.send({ phase: 'done', used: 4, draft: workflow(agenda).draft, submits: 1, image: 'YQ==' })
  run.child.emit('close', 0)
  assert.equal(h.last().phase, 'done')
})
test('a hung process is terminated even if its last message claimed a limit', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = harness({ timeout: 25 })
  const run = h.start({ ...agenda, limit: 1 })
  await run.send(review(0, 0))
  h.host.approve(h.last())
  await run.send({ phase: 'limit', used: 1 })
  t.mock.timers.tick(50)
  await tick()
  assert.equal(run.child.kills, 1)
  assert.equal(h.last().phase, 'timeout')
})

test('Windows and macOS use offscreen pages without probing Linux executables', () => {
  for (const platform of ['win32', 'darwin']) {
    for (const arch of ['x64', 'arm64']) assert.equal(isolatedBackend(platform, arch), 'pages')
  }
  assert.equal(isolatedBackend('linux', 'x64'), 'desktop')
  assert.equal(isolatedBackend('linux', 'arm64'), null)
  assert.equal(isolatedBackend('linux', 'x64', true), 'pages')
  assert.equal(isolatedBackend('unknown', 'x64'), null)
})

test('losing an offscreen form never launches another backend or repeats Save', async () => {
  for (const save of [false, true]) {
    const events = []
    let launches = 0
    const host = createIsolatedController({
      launch() {
        launches++
        throw Error('Unexpected fallback')
      },
      async runPages(task, { review: wait }) {
        if (!save) throw Error('failed to load')
        for (const [index, used] of [0, 1, 3].entries()) await wait(review(index, used))
        throw Error('lost result')
      },
      notify(state) {
        events.push(state)
        if (state.phase === 'review') assert.ok(host.approve(state))
      },
    })
    host.start({ ...agenda, id: randomUUID() })
    await tick()
    assert.equal(events.at(-1).phase, save ? 'unknown' : 'failed')
    assert.equal(events.at(-1).used, save ? 4 : 0)
    assert.equal(launches, 0)
    assert.equal(host.active, false)
  }
})

test('Stop interrupts an offscreen review and revokes the pending approval', async () => {
  const events = []
  let closed = false
  const host = createIsolatedController({
    async runPages(task, { review: wait, signal }) {
      try {
        await wait(review(0, 0))
      } finally {
        closed = signal.aborted
      }
    },
    notify: (state) => events.push(state),
  })
  host.start({ ...agenda, id: randomUUID() })
  await tick()
  const stale = events.at(-1)
  assert.equal(stale.phase, 'review')
  host.stop()
  await tick()
  assert.ok(closed)
  assert.equal(events.at(-1).phase, 'stopped')
  assert.equal(host.approve(stale), false)
})
