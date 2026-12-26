import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { workflow, goalFor, checkProposal, width, height } from './isolated-steps.mjs'

// The renderer can approve one pending step, never send input to the child.
export function createIsolatedController({ launch, runPages, notify, planner, timeout = 180000 }) {
  let current

  function start(data) {
    if (current) throw Error('An isolated desktop is already running')
    const task = workflow(data)
    if (typeof data.id !== 'string' || !/^[a-f0-9-]{36}$/.test(data.id)) throw Error('Invalid run ID')
    const plan = task.input.planner === 'codex' ? planner() : null
    if (task.input.planner === 'codex' && !plan) throw Error('Codex is unavailable')
    const child = runPages ? null : launch()
    let reviewReply
    const abort = new AbortController()
    const job = (current = { id: data.id, stop, approve })
    const history = []
    let index = 0,
      used = 0,
      pending,
      saving = false,
      closed = false,
      processing = false,
      buffer = '',
      result
    const publish = (state) => notify({ id: job.id, used, ...state })
    // A terminal message is provisional until the child exits. Keep the
    // watchdog armed so a hung shutdown cannot leave a live desktop behind.
    const timer = setTimeout(() => stop('timeout'), timeout)
    function stop(phase = 'stopped') {
      if (closed || abort.signal.aborted) return
      result = { phase: saving ? 'unknown' : phase }
      abort.abort()
      pending = null
      reviewReply?.reject(abort.signal.reason)
      child?.stdin.destroy()
      // Bubblewrap propagates parent death to the disposable PID namespace.
      child?.kill('SIGKILL')
    }
    function approve(token) {
      if (closed || result || !pending || pending.token !== token) return false
      const { cost, actions } = pending
      pending = null
      if (used + cost > task.input.limit) {
        stop('limit')
        return false
      }
      if (actions) history.push(...actions)
      saving = task.steps[index].field === 'save'
      used += cost
      if (child) child.stdin.write(JSON.stringify({ approve: index }) + '\n')
      else reviewReply.resolve()
      index++
      publish({ phase: 'running' })
      return true
    }
    async function message(msg) {
      const step = task.steps[index]
      if (msg.used !== used || pending) throw Error()
      if (msg.phase === 'limit') {
        if (!step || used + (step.text ? 2 : 1) <= task.input.limit) throw Error()
        result = { phase: 'limit' }
        return
      }
      if (typeof msg.image !== 'string' || !msg.image.length || !/^[a-zA-Z0-9+/]+=*$/.test(msg.image))
        throw Error()
      const image = 'data:image/jpeg;base64,' + msg.image
      if (msg.phase === 'done') {
        if (step || !saving || msg.submits !== 1 || !isDeepStrictEqual(msg.draft, task.draft)) throw Error()
        result = { phase: 'done', draft: task.draft, image }
        return
      }
      if (!step || msg.phase !== 'review' || msg.index !== index) throw Error()
      const { x, y, width: w, height: h } = msg.box
      if (
        ![x, y, w, h].every(Number.isFinite) ||
        x < width / 2 ||
        y < 0 ||
        w <= 0 ||
        h <= 0 ||
        x + w > width ||
        y + h > height
      )
        throw Error()
      const cost = step.text ? 2 : 1
      if (used + cost > task.input.limit) return stop('limit')
      let actions
      if (plan) {
        publish({ phase: 'planning', image })
        try {
          actions = await plan(
            {
              goal: goalFor(task.input, step.field),
              config: { desktop: true },
              history: [...history],
              memory: [],
              rounds: index + 1,
              screenshotSize: { width, height },
            },
            image,
            abort.signal,
          )
        } catch (error) {
          if (error?.code === 'timeout') return stop('modelTimeout')
          if (error?.code === 'codexUnauthenticated') return stop('loginRequired')
          return stop('modelError')
        }
        if (closed || result) return
        if (!checkProposal(step, msg.box, actions)) return stop('mismatch')
      }
      pending = { token: randomUUID(), cost, actions }
      const summary =
        step.field === 'save' ? task.draft.title || task.draft.vendor + ' · $' + task.draft.total : undefined
      publish({
        phase: 'review',
        token: pending.token,
        field: step.field,
        text: step.text,
        summary,
        cost,
        image,
        box: msg.box,
      })
    }
    function finish(code) {
      closed = true
      clearTimeout(timer)
      const stopped = abort.signal.aborted
      abort.abort()
      reviewReply?.reject(abort.signal.reason)
      if (current !== job) return
      current = null
      if (!result || (!stopped && code !== 0)) result = { phase: saving ? 'unknown' : 'failed' }
      publish(result)
    }
    if (runPages) {
      async function review(msg) {
        abort.signal.throwIfAborted()
        reviewReply = Promise.withResolvers()
        // Stop also releases a pending review while the planner is in flight.
        message(msg).catch(reviewReply.reject)
        await reviewReply.promise
        abort.signal.throwIfAborted()
      }
      async function run() {
        const reply = await runPages(task, { review, signal: abort.signal })
        if (!abort.signal.aborted) await message(reply)
      }
      run().then(
        () => finish(0),
        () => finish(1),
      )
      return true
    }
    child.stderr.on('error', () => stop('failed'))
    child.stderr.resume()
    child.on('error', () => stop('failed'))
    child.stdin.on('error', () => stop('failed'))
    child.stdout.on('error', () => stop('failed'))
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => {
      if (closed || abort.signal.aborted) return
      // A second record after a terminal response makes verification ambiguous.
      if (result) return stop('failed')
      buffer += chunk
      if (buffer.length > 1500000 || processing) return stop('failed')
      if (!buffer.includes('\n')) return
      if (buffer.indexOf('\n') !== buffer.length - 1) return stop('failed')
      processing = true
      const line = buffer
      buffer = ''
      Promise.resolve()
        .then(() => {
          if (!result && !closed) return message(JSON.parse(line))
        })
        .catch(() => stop('failed'))
        .finally(() => {
          processing = false
        })
    })
    child.once('close', finish)
    child.stdin.write(JSON.stringify(task.input) + '\n')
    return true
  }
  return {
    start,
    get active() {
      return !!current
    },
    approve(data) {
      return !!current && current.id === data?.id && current.approve(data.token)
    },
    stop(id) {
      if (current && (!id || current.id === id)) current.stop()
    },
  }
}
