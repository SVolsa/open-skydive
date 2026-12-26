import { spawn } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const files = ['schedule.html', 'studio.html', 'studio.js', 'quotes.html', 'decision.html', 'decision.js']
const runtime = [
  'chrome_crashpad_handler',
  'chrome_100_percent.pak',
  'chrome_200_percent.pak',
  'icudtl.dat',
  'libffmpeg.so',
  'libvk_swiftshader.so',
  'libvulkan.so.1',
  'locales',
  'resources.pak',
  'snapshot_blob.bin',
  'v8_context_snapshot.bin',
  'vk_swiftshader_icd.json',
]
const root = dirname(dirname(fileURLToPath(import.meta.url)))

// Select a backend once. A failed desktop launch must never change backends.
export function isolatedBackend(platform, arch, testPages = false) {
  if (['win32', 'darwin'].includes(platform) || (platform === 'linux' && testPages)) return 'pages'
  return platform === 'linux' && arch === 'x64' ? 'desktop' : null
}

export function isolatedAvailable(bin = '/usr/bin') {
  return (
    process.platform === 'linux' &&
    process.arch === 'x64' &&
    process.getuid() !== 0 &&
    process.geteuid() !== 0 &&
    [join(bin, 'Xvfb'), join(bin, 'xvfb-run'), '/usr/bin/bwrap', '/usr/bin/xauth'].every((p) => existsSync(p))
  )
}

export function launchIsolated({ electron = process.execPath, bin = '/usr/bin' } = {}) {
  if (!isolatedAvailable(bin)) throw Error('Missing isolated desktop runtime')
  // Mount only the Electron runtime, worker and trusted sample files. Do not
  // mount the parent application, its settings, login, workspace or display.
  const app = '/runtime/resources/app'
  const args = [
    '--unshare-all',
    '--unshare-net',
    '--unshare-pid',
    '--die-with-parent',
    '--new-session',
    '--clearenv',
    '--proc',
    '/proc',
    '--dev',
    '/dev',
    '--tmpfs',
    '/dev/shm',
    '--tmpfs',
    '/tmp',
  ]
  function bind(from, to = from) {
    args.push('--ro-bind', realpathSync(from), to)
  }
  for (const path of ['/usr/bin', '/usr/lib', '/usr/lib64', '/usr/share', '/etc/fonts', '/etc/ld.so.cache'])
    bind(path)
  for (const dir of ['bin', 'lib', 'lib64']) args.push('--symlink', 'usr/' + dir, '/' + dir)
  bind('/usr/bin/awk', '/runtime/awk')
  bind(join(bin, 'Xvfb'), '/runtime/Xvfb')
  bind(join(bin, 'xvfb-run'), '/runtime/xvfb-run')
  bind(electron, '/runtime/electron')
  for (const name of runtime) bind(join(dirname(electron), name), '/runtime/' + name)
  bind(join(root, 'desktop', 'isolated-package.json'), app + '/package.json')
  for (const f of ['isolated-worker.mjs', 'isolated-steps.mjs', 'isolated-samples.mjs'])
    bind(join(root, 'desktop', f), app + '/' + f)
  for (const f of files) bind(join(root, 'tools', 'fixtures', f), app + '/fixtures/' + f)
  args.push(
    '--setenv',
    'PATH',
    '/runtime:/usr/bin',
    '--setenv',
    'HOME',
    '/tmp/home',
    '--setenv',
    'LANG',
    'C.UTF-8',
    '--remount-ro',
    '/',
    '--chdir',
    app,
    '--',
    '/bin/sh',
    '-ec',
    'mkdir -m 700 "$HOME"; mkdir -m 1777 /tmp/.X11-unix; exec xvfb-run -s "-screen 0 1360x560x24 -nolisten tcp" /runtime/electron --ozone-platform=x11 --disable-gpu --disable-dev-shm-usage --force-device-scale-factor=1 --user-data-dir=/tmp/profile',
  )
  return spawn('/usr/bin/bwrap', args, {
    cwd: '/',
    env: { PATH: '/usr/bin' },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
}
