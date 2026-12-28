#!/usr/bin/env node
// Takes the place of the Stripe CLI, see stripeCli.ts. `listen` prints a signing secret and forwards
// the events that `trigger` creates, signed like Stripe does it. Contacts nothing but the forward URL.
const { spawnSync } = require('node:child_process')
const { createHmac, randomUUID } = require('node:crypto')
const { appendFileSync, existsSync, readFileSync } = require('node:fs')
const { join } = require('node:path')

const file = name => join(__dirname, name)
const mode = readFileSync(file('mode'), 'utf8')
const [command, ...args] = process.argv.slice(2)

// The npm package @stripe/cli installs a script that starts the real program like this
if (mode === 'npm' && !process.env.IS_PROGRAM) {
  process.exit(spawnSync(process.execPath, process.argv.slice(1), { stdio: 'inherit', env: { ...process.env, IS_PROGRAM: '1' } }).status)
}

appendFileSync(file('calls'), `${JSON.stringify({ pid: process.pid, args: process.argv.slice(2), env: process.env })}\n`)

function fail(message) {
  console.error(message)
  process.exit(1)
}

const FLAGS = {
  listen: { '--events': 1, '--all-snapshot': 0, '--all-thin': 0, '--forward-to': 1, '--forward-connect-to': 1, '--skip-verify': 0 },
  trigger: { '--stripe-account': 1 },
}
const options = {}
const words = []
for (let index = 0; index < args.length; index++) {
  const arg = args[index]
  if (!arg.startsWith('-')) words.push(arg)
  else if (!Object.hasOwn(FLAGS[command] ?? {}, arg)) fail(`unknown flag: ${arg}`)
  else options[arg] = FLAGS[command][arg] ? args[++index] : true
}

const key = process.env.STRIPE_API_KEY
if (mode === 'refused') fail(`time="…" level=fatal msg="Authorization failed, status=401, Invalid API Key provided: ${key}"`)

const secret = `whsec_${createHmac('sha256', 'cli').update(String(key)).digest('hex')}`
const events = () => existsSync(file('events')) ? readFileSync(file('events'), 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []

if (mode === 'silent') {
  console.error('Something that nobody expects')
  setInterval(() => {}, 1000)
}
else if (command === 'trigger') {
  appendFileSync(file('events'), `${JSON.stringify({
    id: `evt_${randomUUID().replaceAll('-', '')}`,
    object: 'event',
    type: words[0],
    account: options['--stripe-account'],
    created: Math.floor(Date.now() / 1000),
    livemode: false,
    data: { object: { id: 'obj_1' } },
  })}\n`)
  console.log('Trigger succeeded! Check dashboard for event details.')
}
else {
  if (!options['--events'] && !options['--all-snapshot'] && !options['--all-thin']) fail('choose the events to forward')
  // The end of the secret is within the last 4000 characters, its start is not
  if (mode === 'long') fail(`error: ${secret} ${'x'.repeat(3960)}`)
  if (mode === 'stubborn') process.on('SIGTERM', () => {})
  if (mode === 'noisy') process.stderr.write('x'.repeat(100_000))

  const ready = `\n> Ready! Your webhook signing secret is \u001B[1m${secret}\u001B[0m (^C to quit)\n`
  // Two parts, the first one ends in the middle of the secret
  process.stderr.write(ready.slice(0, 60))
  setTimeout(() => {
    process.stderr.write(ready.slice(60))
    if (mode === 'noisy') process.stderr.write(`${'2026-12-24 --> invoice.paid [evt_1]\n'.repeat(1000)}`)
    if (mode === 'crash') setTimeout(fail, 100, `error: connection lost, secret was ${secret}`)
  }, 50)

  let sent = events().length
  setInterval(() => {
    for (const event of events().slice(sent)) {
      sent++
      const url = event.account ? options['--forward-connect-to'] ?? options['--forward-to'] : options['--forward-to']
      if (!url || (options['--events'] && !options['--events'].split(',').includes(event.type))) continue
      const body = JSON.stringify(event)
      const signature = createHmac('sha256', secret).update(`${event.created}.${body}`).digest('hex')
      fetch(url, { method: 'POST', body, headers: { 'content-type': 'application/json', 'stripe-signature': `t=${event.created},v1=${signature}` } })
        .then(({ status }) => console.log(`<--  [${status}] POST ${url} [${event.id}]`), error => console.log(String(error)))
    }
  }, 50)
}
