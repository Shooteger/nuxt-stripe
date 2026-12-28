import { copyFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export type FakeCliMode = 'ok' | 'refused' | 'silent' | 'noisy' | 'crash' | 'long' | 'stubborn' | 'npm'

export function isRunning(pid: number): boolean {
  try {
    return process.kill(pid, 0)
  }
  catch {
    return false
  }
}

/** Installs a program with the name `stripe` in a new folder. A real one is never started: the folder is all of PATH */
export function installFakeCli(mode: FakeCliMode = 'ok') {
  const dir = mkdtempSync(join(realpathSync(tmpdir()), 'nuxt-stripe-cli-'))
  copyFileSync(fileURLToPath(new URL('fakeStripeCli.cjs', import.meta.url)), join(dir, 'stripe'))
  // For the first line of the program
  symlinkSync(process.execPath, join(dir, 'node'))
  const setMode = (mode: FakeCliMode) => writeFileSync(join(dir, 'mode'), mode)
  setMode(mode)

  const calls = () => existsSync(join(dir, 'calls'))
    ? readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n').map(line => JSON.parse(line) as { pid: number, args: string[], env: Record<string, string> })
    : []
  return {
    /** For PATH */
    path: dir,
    setMode,
    calls,
    remove() {
      for (const { pid } of calls()) if (isRunning(pid)) process.kill(pid, 'SIGKILL')
      rmSync(dir, { recursive: true })
    },
  }
}
