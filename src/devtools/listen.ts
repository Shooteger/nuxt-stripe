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

function read(file: string): string {
  try {
    return readFileSync(file, 'utf8')
  }
  catch {
    // Without the file the command is less specific, but still right
    return ''
  }
}

/** The event types that a webhook route has a handler for, undefined when its file does not say it */
export function handledTypes(file: string, source = read(file)): string[] | undefined {
  // Same length as the source, with strings and comments blanked out
  const code = stripLiteral(source)
  const on = /\bon\s*:\s*\{/.exec(code)
  return on ? objectKeys(source, code, on.index + on[0].length - 1) : undefined
}

/** The command to copy into a shell. zsh refuses brackets without quotes, and thin events have them */
export const listenCommand = (args: string[]) => ['stripe', ...args.map(arg => /[[\]]/.test(arg) ? `"${arg}"` : arg)].join(' ')

/** The arguments of the Stripe CLI for sending events to a local webhook route */
export function listenArgs(file: string, url: string): string[] {
  const source = read(file)
  const types = handledTypes(file, source)

  // Thin events have a version in front. The CLI refuses both formats in one command
  const snapshots = types?.filter(type => /^(?!v\d\.)[\w.]+$/.test(type))
  // Not `--all-thin`: Stripe sends a thin copy of nearly every event of the account
  const thin = types?.filter(type => /^v\d\.[\w.[\]]+$/.test(type))
  const wanted = snapshots?.length ? snapshots : thin
  const events = wanted?.length ? ['--events', wanted.join(',')] : ['--all-snapshot']

  const secrets = /\bsecrets\s*:\s*\[([^\]]*)\]/.exec(source)?.[1]
  const target = secrets && /^['"]connect['"],?$/.test(secrets.trim()) ? '--forward-connect-to' : '--forward-to'
  return ['listen', ...events, target, url, ...url.startsWith('https:') ? ['--skip-verify'] : []]
}
