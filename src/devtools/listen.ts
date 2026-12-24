import { readFileSync } from 'node:fs'
import { stripLiteral } from 'strip-literal'

/** The names of the keys of the object that starts at `start`, without nested ones */
function objectKeys(source: string, code: string, start: number): string[] | undefined {
  const keys: string[] = []
  let depth = 0
  let from = start + 1
  for (let index = start; index < code.length; index++) {
    const char = code[index]!
    if ('{(['.includes(char)) depth++
    else if ('})]'.includes(char)) depth--
    if (depth === 0 || (depth === 1 && char === ',')) {
      const entry = source.slice(from, index)
      const key = /^\s*(?:async\s+)?(?:'([^']+)'|"([^"]+)")/.exec(entry.replace(/\/\/.*|\/\*[\s\S]*?\*\//g, ''))
      if (key) keys.push((key[1] ?? key[2])!)
      // A spread or a computed key: the list would not be complete
      else if (code.slice(from, index).trim()) return undefined
      from = index + 1
    }
    if (depth === 0) return keys
  }
  return undefined
}

/** The command that sends events of Stripe to a local webhook route */
export function listenCommand(file: string, url: string): string {
  let source = ''
  try {
    source = readFileSync(file, 'utf8')
  }
  catch {
    // Without the file the command is less specific, but still right
  }
  // Same length as the source, with strings and comments blanked out
  const code = stripLiteral(source)
  const on = /\bon\s*:\s*\{/.exec(code)
  const types = on ? objectKeys(source, code, on.index + on[0].length - 1) : undefined

  // Thin events have a version in front, and Stripe sends both formats separately
  const snapshots = types?.filter(type => /^(?!v\d\.)[\w.]+$/.test(type))
  const events = snapshots?.length ? `--events ${snapshots.join(',')}` : types?.length ? '--all-thin' : '--all-snapshot'

  const secrets = /\bsecrets\s*:\s*\[([^\]]*)\]/.exec(source)?.[1]
  const target = secrets && /^['"]connect['"],?$/.test(secrets.trim()) ? '--forward-connect-to' : '--forward-to'
  return `stripe listen ${events} ${target} ${url}${url.startsWith('https:') ? ' --skip-verify' : ''}`
}
