import { spawn } from 'node:child_process'
import { mkdir, readdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DOMParser, XMLSerializer, onErrorStopParsing } from '@xmldom/xmldom'

const PROFILE = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry">
  <item oor:path="/org.openoffice.Office.Common/Filter/Microsoft/Import">
    <prop oor:name="MathTypeToMath" oor:op="fuse"><value>false</value></prop>
  </item>
  <item oor:path="/org.openoffice.Office.Common/Security/Scripting">
    <prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop>
  </item>
</oor:items>`

const fileUrl = (path: string): string => pathToFileURL(path).href

// macOS's spell checker calls AppKit even in headless mode. Supply a private
// service list and font cache; never edit LibreOffice or the user's profile.
async function configureMac(executable: string, temp: string, env: NodeJS.ProcessEnv): Promise<string[]> {
  const binary = await realpath(executable).catch(() => executable)
  const resources = dirname(binary).endsWith('/Contents/MacOS')
    ? resolve(dirname(binary), '../Resources')
    : '/Applications/LibreOffice.app/Contents/Resources'
  const services = join(resources, 'services')
  const registry = await readFile(join(services, 'services.rdb'), 'utf8').catch(() => null)
  if (!registry) return []
  const xml = new DOMParser({ onError: onErrorStopParsing }).parseFromString(registry, 'application/xml')
  for (const item of Array.from(xml.getElementsByTagName('implementation'))) {
    if (item.getAttribute('name') !== 'org.openoffice.lingu.MacOSXSpellChecker') continue
    const parent = item.parentNode!
    parent.removeChild(item)
    if (!parent.childNodes.length) parent.parentNode!.removeChild(parent)
  }
  const headless = join(temp, 'headless-services.rdb')
  await writeFile(headless, new XMLSerializer().serializeToString(xml))
  const extra = (await readdir(services)).filter((name) => name !== 'services.rdb' && name.endsWith('.rdb'))
  const list = [headless, ...extra.map((name) => join(services, name))].map(fileUrl).join(' ')
  env.SAL_USE_VCLPLUGIN = 'svp'
  env.FONTCONFIG_FILE = join(temp, 'fonts.conf')
  const fonts = join(resources, 'fonts').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  await writeFile(env.FONTCONFIG_FILE, `<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
<fontconfig>
  <dir>/System/Library/Fonts</dir><dir>/Library/Fonts</dir><dir>${fonts}</dir>
  <cachedir prefix="xdg">fontconfig</cachedir>
  <alias><family>SimSun</family><prefer><family>Songti SC</family></prefer></alias>
  <alias><family>SimHei</family><prefer><family>Heiti SC</family></prefer></alias>
</fontconfig>`)
  return [`-env:URE_MORE_SERVICES=${list}`]
}

/** Wait for the tool to exit before deleting its working directory. */
export function runOffice(exe: string, args: string[], env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<void> {
  return new Promise((resolveRun, reject) => {
    signal?.throwIfAborted()
    const group = process.platform !== 'win32'
    const child = spawn(exe, args, { env, windowsHide: true, detached: group, stdio: 'ignore' })
    let timedOut = false
    let stopped = false
    const stop = (): void => {
      if (!child.pid || stopped || child.exitCode !== null || child.signalCode !== null) return
      stopped = true
      if (group) {
        // The launcher may have started a separate soffice.bin.
        try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') }
      } else {
        const kill = spawn('taskkill.exe', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
        kill.once('error', () => child.kill())
        kill.once('close', (code) => { if (code !== 0) child.kill() })
      }
    }
    const timer = setTimeout(() => { timedOut = true; stop() }, 180_000)
    signal?.addEventListener('abort', stop, { once: true })
    let launchError = false
    child.once('error', () => { launchError = true })
    child.once('close', (code) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      if (signal?.aborted) reject(signal.reason)
      else if (timedOut) reject(new Error('LibreOffice 转换超时'))
      else if (launchError) reject(new Error('无法启动 LibreOffice，请检查设置中的可执行文件路径'))
      else if (code !== 0) reject(new Error(`LibreOffice 转换失败（退出码 ${code}）`))
      else resolveRun()
    })
  })
}

const FILTERS = {
  docx: 'docx:Office Open XML Text',
  pdf: 'pdf:writer_pdf_Export',
  png: 'png:draw_png_Export'
}

export async function createOffice(sofficePath: string, temp: string, signal?: AbortSignal) {
  if (!sofficePath.trim()) throw new Error('请先在设置中配置 LibreOffice')
  const profile = join(temp, 'profile')
  const env = { ...process.env }
  for (const key of ['XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME', 'TMPDIR']) {
    const dir = join(temp, key)
    await mkdir(dir)
    env[key] = dir
  }
  env.TMP = env.TEMP = env.TMPDIR
  await mkdir(join(profile, 'user'), { recursive: true })
  await writeFile(join(profile, 'user/registrymodifications.xcu'), PROFILE)
  const base = process.platform === 'darwin' ? await configureMac(sofficePath, temp, env) : []
  base.push(`-env:UserInstallation=${fileUrl(profile)}`, '--headless', '--norestore', '--nofirststartwizard')
  return async (source: string, format: keyof typeof FILTERS): Promise<string> => {
    const dir = join(temp, format)
    await mkdir(dir)
    await runOffice(sofficePath, [...base, '--convert-to', FILTERS[format], '--outdir', dir, resolve(source)], env, signal)
    signal?.throwIfAborted()
    // LibreOffice can return zero for a broken or password-protected document.
    const names = (await readdir(dir)).filter((name) => name.toLowerCase().endsWith('.' + format))
    const output = names.length === 1 && join(dir, names[0]!)
    const info = output ? await stat(output) : null
    if (!output || !info?.isFile() || !info.size) {
      throw new Error(`LibreOffice 未能生成 ${format.toUpperCase()}，请检查文件是否损坏或加密`)
    }
    return output
  }
}
