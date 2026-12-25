/**
 * [INPUT]: 接收用户的打开指令和已执行双击的只读前台采样函数。
 * [OUTPUT]: 核实稳定前台。到期时仅允许补足当前目标的三次采样。
 * [POS]: 在 Session 记录输入后验证结果，不发出输入或保存窗口信息。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { delay } from './actions.mjs'

export const unconfirmedOpen = '已发送双击，未确认目标应用已到前台，请检查屏幕'
const changed = '已发送双击，前台窗口已变化，未核实打开的目标'
const sent = '已发送双击，未核实打开的目标'
const aliases = new Map([
  ['微信', ['wechat', 'weixin']], ['wechat', ['wechat', 'weixin']],
  ['记事本', ['notepad']], ['谷歌浏览器', ['chrome']], ['google chrome', ['chrome']],
  ['计算器', ['calculatorapp', 'calculator']], ['calculator', ['calculatorapp', 'calculator']],
  ['edge', ['msedge']], ['microsoft edge', ['msedge']], ['visual studio code', ['code']],
])

// 只解析独立的启动命令。文件路径、对话、复合操作仍交给原有规划流程。
export function desktopAppNames(goal) {
  if (typeof goal !== 'string') return
  const command = goal.trim().replace(/[。.!！]$/, '').trim()
  const match = /^(?:(?:请)?(?:打开|启动)\s*|(?:open|launch|start|abrir|abre)\s+)(.+)$/iu.exec(command)
  if (!match) return
  const target = match[1].trim().toLowerCase()
  const name = target.replace(/\.exe$/, '')
  if (aliases.has(name)) return aliases.get(name)
  // 不把任意英文文件夹名当成进程名。显式启动或指定可执行文件时支持其他程序。
  if (!/^[a-z][a-z0-9_-]{0,62}$/.test(name) || name === 'explorer') return
  if (!target.endsWith('.exe') && !/^(?:launch |(?:请)?启动)/i.test(command) &&
      !/^(?:chrome|notepad|msedge|firefox|weixin|qq|code|electron)$/.test(name)) return
  return [name]
}

// 同一个窗口连续三次匹配才能确认。中间出现空值、旧前台或其他窗口时重新计数。
export async function observeDesktopOpen(read, initial, names, signal, wait = delay) {
  const sample = () => {
    let current
    try {
      current = read()
    } catch {
      return null
    }
    if (initial == null) return null
    if (current?.desktop) return current
    if (!current?.id || current.id === initial || typeof current.name !== 'string' || !current.name) return null
    if (names && !names.includes(current.name.toLowerCase())) return null
    return current
  }
  let previous, matches = 0
  // 通常观察 2.4 秒。只有从同一桌面直接进入目标窗口，才允许等到 6.4 秒。
  const attempts = names ? 25 : 9
  let canExtend = Boolean(names)
  let limit = 65
  for (let i = 0; i < (canExtend ? limit : attempts); i++) {
    if (i) await wait(100, signal)
    signal.throwIfAborted()
    const current = sample()
    signal.throwIfAborted()
    const id = current?.id
    if (!current || (previous && id !== previous)) canExtend = false
    // 到期前已看到目标时，最多再采两次。只给首次命中的同一窗口补足样本。
    if (canExtend && id && !previous) limit = Math.max(limit, i + 3)
    matches = id && id === previous ? matches + 1 : 1
    previous = id
    if (id && matches === 3) {
      if (!names) return { message: changed }
      return {
        recheck() {
          if (sample()?.id !== id) throw Error(unconfirmedOpen)
        },
      }
    }
  }
  // 只有全部样本都来自已审批桌面时才提供复查。短暂出现的窗口不算。
  if (canExtend && !previous) return { waiting: true }
  if (names) throw Error(unconfirmedOpen)
  return { message: sent }
}
