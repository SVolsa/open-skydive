import { openMic, endMic } from './media.mjs'

export function isolatedPanel({ call, pick, caps, device }) {
  const $ = (name) => document.getElementById('iso' + name)
  const dialog = document.getElementById('isolated')
  const button = document.getElementById('isolateBtn')
  const pages = caps().mode === 'pages'
  const title = pages
    ? pick('Isolated practice', '隔离练习', 'Práctica aislada')
    : pick('Isolated desktop', '隔离桌面', 'Escritorio aislado')
  button.hidden = false
  button.querySelector('span').textContent = title
  $('Title').textContent = title
  $('Close').ariaLabel = pick('Close', '关闭', 'Cerrar')
  $('Note').textContent = pages
    ? pick(
        'Temporary offscreen pages · Sample forms only · No system desktop control',
        '临时离屏页面 · 仅操作内置样例表单 · 不控制系统桌面',
        'Páginas temporales en segundo plano · Solo formularios de ejemplo · Sin control del escritorio',
      )
    : pick(
        'Temporary Linux desktop · Sample files only · The desktop is discarded after each run.',
        '临时 Linux 桌面 · 仅操作样例文件 · 每次结束后销毁环境',
        'Escritorio Linux temporal · Solo archivos de ejemplo · Se descarta al terminar.',
      )
  $('KindLabel').textContent = pick('Workflow', '任务', 'Tarea')
  $('Kind').options[0].text = pick('Workshop agenda', '安排课程', 'Agenda de taller')
  $('Kind').options[1].text = pick('Compare quotes', '比较报价', 'Comparar ofertas')
  $('PlannerLabel').textContent = pick('Planner', '规划方式', 'Planificador')
  $('Planner').options[0].text = pick('Local · offline', '本地 · 离线', 'Local · sin conexión')
  $('LimitLabel').textContent = pick('Action limit', '动作上限', 'Límite de acciones')
  $('SlotLabel').textContent = pick('Time', '时段', 'Horario')
  $('Slot').options[0].text = pick('Evening', '晚场', 'Tarde')
  $('Slot').options[1].text = pick('Morning', '早场', 'Mañana')
  $('QuantityLabel').textContent = pick('Kits (1–8)', '套数（1–8）', 'Kits (1–8)')
  $('TextLabel').textContent = pick('Session title', '课程标题', 'Título del taller')
  $('Start').textContent = pick('Start', '开始', 'Iniciar')
  $('Stop').textContent = pick('Stop', '停止', 'Detener')
  $('Frame').alt = pick('Private desktop preview', '隔离桌面预览', 'Vista del escritorio aislado')
  const fields = {
    morning: $('Slot').options[1].text,
    evening: $('Slot').options[0].text,
    title: $('TextLabel').textContent,
    vendor: pick('Vendor', '供应商', 'Proveedor'),
    total: pick('Total', '总价', 'Total'),
    rationale: pick('Calculation', '计算依据', 'Cálculo'),
    save: pick('Save the draft once', '保存一次草稿', 'Guardar el borrador una vez'),
  }
  const messages = {
    starting: pick('Starting a clean desktop…', '正在启动全新桌面…', 'Iniciando el escritorio…'),
    planning: pick('Codex is checking the preview…', 'Codex 正在查看预览…', 'Codex está revisando la vista…'),
    running: pick('Verifying the action…', '正在核验执行结果…', 'Verificando la acción…'),
    done: pick(
      'One save verified. Desktop discarded.',
      '已核验，仅提交一次。桌面已销毁。',
      'Se verificó un envío. Escritorio descartado.',
    ),
    limit: pick(
      'Action limit reached before saving.',
      '已到动作上限，没有保存。',
      'Límite alcanzado antes de guardar.',
    ),
    stopped: pick('Stopped before saving.', '已停止，没有保存。', 'Detenido antes de guardar.'),
    unknown: pick(
      'Save unverified. No retry.',
      '无法确认保存结果，未重试。',
      'No se pudo verificar el envío. Sin reintentos.',
    ),
    failed: pick(
      'Could not run this desktop. Check Bubblewrap, Xvfb and user namespaces.',
      '隔离桌面运行失败。请检查 Bubblewrap、Xvfb 和用户命名空间。',
      'Comprueba Bubblewrap, Xvfb y los espacios de nombres.',
    ),
    mismatch: pick(
      'Unexpected model action blocked.',
      '已拦截与当前目标不符的模型操作。',
      'Acción inesperada del modelo bloqueada.',
    ),
    timeout: pick(
      'Time limit reached. Desktop closed.',
      '已到时间上限，桌面已关闭。',
      'Se agotó el tiempo. Escritorio cerrado.',
    ),
    modelTimeout: pick(
      'Codex timed out. No retry.',
      'Codex 超时，未重试。',
      'Codex agotó el tiempo. Sin reintentos.',
    ),
    loginRequired: pick(
      'Codex could not authorize this request. Check the CLI login.',
      'Codex 请求未获授权，请检查 CLI 登录。',
      'Codex rechazó la solicitud. Revisa la sesión.',
    ),
    modelError: pick(
      'Codex unavailable. Check the CLI login and model.',
      'Codex 不可用，请检查 CLI 登录和模型。',
      'Comprueba la sesión y el modelo de Codex.',
    ),
  }
  if (pages) {
    messages.starting = pick('Opening sample pages…', '正在打开样例页面…', 'Abriendo páginas de ejemplo…')
    messages.done = pick(
      'One save verified. Pages closed.',
      '已核验一次提交，页面已关闭。',
      'Envío verificado. Páginas cerradas.',
    )
    messages.failed = pick(
      'Could not run the sample. Check the app installation.',
      '样例运行失败，请检查应用安装。',
      'No se pudo ejecutar el ejemplo. Revisa la instalación.',
    )
    messages.timeout = pick(
      'Time limit reached. Pages closed.',
      '已到时间上限，页面已关闭。',
      'Tiempo agotado. Páginas cerradas.',
    )
    $('Frame').alt = pick('Sample pages', '样例页面预览', 'Páginas de ejemplo')
  }
  const status = (text) => {
    $('Status').textContent = text
  }
  let id,
    token,
    recording,
    timer,
    stopping = false,
    capturing = false,
    sequence = 0,
    revision = 0
  function controls() {
    const agenda = $('Kind').value === 'agenda'
    $('QuantityRow').hidden = agenda
    $('TextRow').hidden = $('SlotRow').hidden = !agenda
    for (const el of $('Inputs').querySelectorAll('select,input')) el.disabled = !!id || !!recording
    $('Voice').disabled = !!id
    $('Voice').textContent = recording
      ? pick('Cancel', '取消', 'Cancelar')
      : pick('Dictate', '口述', 'Dictar')
    $('Start').hidden = !!id
    $('Start').disabled = !!recording || !caps().available
    $('Stop').hidden = !id
    $('Approve').hidden = !token
    const info = agenda
      ? pick(
          '4 actions. Review the slot, title and save separately.',
          '共 4 个动作，时段、填写标题和保存分别确认。',
          '4 acciones. Revisa horario, título y envío por separado.',
        )
      : pick(
          '7 actions. Lowest total with shipping and delivery within two days.',
          '共 7 个动作，选择两天内送达且含运费总价最低的报价。',
          '7 acciones. Menor total con envío y entrega en dos días.',
        )
    $('Info').textContent =
      info +
      ($('Planner').value === 'codex'
        ? pick(
            ' Codex receives the task and each preview. Uses your quota.',
            ' Codex 将收到任务和每步截图，消耗订阅额度。',
            ' Codex recibirá la tarea y las capturas. Consume cuota.',
          )
        : '')
  }
  function reset() {
    status(caps().available ? '' : messages.failed)
    $('Preview').hidden = $('Result').hidden = true
    $('Frame').removeAttribute('src')
    $('Result').textContent = $('Count').textContent = ''
    controls()
  }
  async function update(state) {
    if (!id || state.id !== id) return
    const { phase, field } = state
    const active = ['planning', 'running', 'review'].includes(phase)
    if (stopping && active) return
    const current = ++revision
    const ring = $('Preview').querySelector('span')
    ring.hidden = true
    token = null
    if (state.image) {
      $('Frame').src = state.image
      $('Preview').hidden = false
    }
    if (phase === 'review') {
      // Changing src need not replace the previous pixels synchronously.
      // An old decode must not enable approval after Stop or a new review.
      controls()
      try {
        await $('Frame').decode()
      } catch {
        if (current === revision) stop()
        return
      }
      if (current !== revision || !dialog.open) return
      ring.hidden = false
      token = state.token
      const box = state.box
      Object.assign(ring.style, {
        left: box.x / 13.6 + '%',
        top: box.y / 5.6 + '%',
        width: box.width / 13.6 + '%',
        height: box.height / 5.6 + '%',
      })
      $('Approve').textContent =
        field === 'save'
          ? pick('Save draft', '保存草稿', 'Guardar borrador')
          : pick('Approve', '确认执行', 'Aprobar')
      const details = state.summary || state.text
      status(fields[field] + (details ? ' · ' + details : ''))
    } else status(messages[phase])
    $('Count').textContent = state.used + ' / ' + $('Limit').value + pick(' actions', ' 个动作', ' acciones')
    if (!active) {
      stopping = false
      id = null
      if (phase === 'done') {
        $('Result').hidden = false
        $('Result').textContent = state.draft.slot
          ? fields[state.draft.slot] + ' · ' + state.draft.title
          : state.draft.vendor + ' · $' + state.draft.total + ' · ' + state.draft.rationale
      }
    }
    controls()
  }
  const stop = () => {
    if (!id || stopping) return
    stopping = true
    revision++
    token = null
    controls()
    call('isolatedStop', { id }).catch(() => {})
  }
  $('Start').onclick = async (event) => {
    if (id || recording || event.detail > 1) return
    if (
      !$('Limit').reportValidity() ||
      !$('Limit').value ||
      ($('Kind').value === 'agenda'
        ? !$('Text').value.trim()
        : !$('Quantity').reportValidity() || !$('Quantity').value)
    ) {
      status(
        pick(
          'Check the task and action limit.',
          '请检查任务内容和动作上限。',
          'Comprueba la tarea y el límite.',
        ),
      )
      return
    }
    reset()
    const run = (id = crypto.randomUUID())
    controls()
    status(messages.starting)
    const input = {
      id,
      kind: $('Kind').value,
      slot: $('Slot').value,
      title: $('Text').value,
      quantity: $('Quantity').valueAsNumber,
      limit: $('Limit').valueAsNumber,
      planner: $('Planner').value,
    }
    if (!(await call('isolatedStart', input).catch(() => false)))
      update({ id: run, used: 0, phase: 'failed' })
  }
  $('Approve').onclick = async (event) => {
    if (!token || !id || event.detail > 1) return
    const approval = { id, token }
    token = null
    controls()
    if (!(await call('isolatedApprove', approval).catch(() => false)) && id === approval.id) stop()
  }
  function stopVoice(text = '') {
    if (!recording) return
    const previous = recording
    recording = null
    clearTimeout(timer)
    if (capturing) endMic()
    capturing = false
    call('voiceTest', { id: previous, stop: true }).catch(() => {})
    status(text)
    controls()
  }
  const failure = pick(
    'Check the local speech pack and microphone.',
    '请检查本地语音包和麦克风。',
    'Comprueba el paquete de voz y el micrófono.',
  )
  $('Voice').onclick = async () => {
    if (recording) return stopVoice()
    if (id) return
    reset()
    const current = (recording = --sequence)
    controls()
    status(pick('Preparing microphone…', '正在准备麦克风…', 'Preparando el micrófono…'))
    // Loading a cold speech pack can take most of the preparation window.
    // The main process starts its own listening timeout only once ASR is ready.
    timer = setTimeout(() => stopVoice(failure), 45000)
    const ok = await call('voiceTest', { id: current }).catch(() => false)
    if (current === recording && ok !== true) stopVoice(failure)
  }
  function voice(data) {
    if (!recording || data.id !== recording) return false
    const current = recording
    if (data.ready) {
      clearTimeout(timer)
      timer = setTimeout(() => stopVoice(failure), 20000)
      capturing = true
      openMic(16000, {
        deviceId: device(),
        onSamples: (pcm) => {
          if (recording === current) window.sky.audio(pcm, current)
        },
        onEnded: () => {
          if (recording === current) stopVoice(failure)
        },
      })
        .then((ok) => {
          if (recording === current)
            ok ? status(pick('Say the title…', '请说课程标题…', 'Di el título…')) : stopVoice(failure)
        })
        .catch(() => {
          if (recording === current) stopVoice(failure)
        })
    } else if (data.final && data.text) {
      if (data.text.length > 96)
        stopVoice(pick('Title too long.', '标题过长，请重试。', 'Título demasiado largo.'))
      else {
        $('Text').value = data.text
        stopVoice(
          pick(
            'Review the title before starting.',
            '请核对标题后再开始。',
            'Revisa el título antes de empezar.',
          ),
        )
      }
    } else if (data.text) status(data.text)
    else stopVoice(failure)
    return true
  }
  $('Inputs').oninput = () => {
    if (!id && !recording) reset()
  }
  $('Stop').onclick = stop
  $('Close').onclick = () => dialog.close()
  dialog.onkeydown = (event) => {
    if (event.repeat && event.target.tagName === 'BUTTON' && ['Enter', ' '].includes(event.key))
      event.preventDefault()
  }
  dialog.onclose = () => {
    stopVoice()
    stop()
  }
  dialog.oncancel = (event) => {
    if (recording || id) {
      event.preventDefault()
      if (recording) stopVoice()
      else stop()
    }
  }
  window.addEventListener('blur', () => stopVoice())
  window.addEventListener('pagehide', () => {
    stopVoice()
    stop()
  })
  button.onclick = () => {
    if (!id) {
      $('Planner').options[1].disabled = !caps().codex
      $('Planner').value = 'local'
      reset()
    }
    dialog.showModal()
  }
  return {
    get open() {
      return dialog.open
    },
    voice,
    update,
  }
}
