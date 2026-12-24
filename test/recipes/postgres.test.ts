import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runEventStoreSuite } from '../utils/event-store-suite'
import { importClient, readRecipe } from './recipe'

const url = process.env.TEST_POSTGRES_URL
const recipe = readRecipe('event-store-postgres')
const [table, supabase, cleanUp] = recipe.sql as [string, string, string]

/** The part of Supabase's REST API that supabase-js uses here. Runs every request as the service role */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function supabaseApi(pool: any) {
  const quote = (value: unknown) => `'${String(value).replaceAll('\'', '\'\'')}'`
  const pairs = (values: object, separator: string) => Object.entries(values).map(([name, value]) => `${name} ${separator} ${quote(value)}`)

  return async (input: string, init: { method: string, body?: string }) => {
    const { pathname, searchParams } = new URL(input)
    const body = init.body ? JSON.parse(init.body) : {}
    const filters = pairs(Object.fromEntries([...searchParams].map(([name, value]) => [name, value.replace(/^eq\./, '')])), '=').join(' and ')
    const sql = pathname.includes('/rpc/')
      ? `select ${pathname.split('/').pop()}(${pairs(body, '=>').join(', ')}) as result`
      : init.method === 'PATCH'
        ? `update stripe_events set ${pairs(body, '=').join(', ')} where ${filters}`
        : `delete from stripe_events where ${filters}`

    const client = await pool.connect()
    try {
      await client.query('set role service_role')
      const { rows } = await client.query(sql)
      return pathname.includes('/rpc/') ? Response.json(rows[0].result) : new Response(null, { status: 204 })
    }
    catch (error) {
      return Response.json({ message: String(error) }, { status: 400 })
    }
    finally {
      await client.query('reset role')
      client.release()
    }
  }
}

describe.skipIf(!url)('Postgres recipe', () => {
  const database = `stripe_events_${crypto.randomUUID().replaceAll('-', '')}`
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let admin: any, pool: any

  beforeAll(async () => {
    const { Pool } = (await importClient('pg')).default
    admin = new Pool({ connectionString: url, max: 1 })
    await admin.query(`create database ${database}`)
    const connectionString = new URL(url!)
    connectionString.pathname = `/${database}`
    // As many connections as parallel deliveries in the suite
    pool = new Pool({ connectionString: connectionString.href, max: 30 })

    for (const role of ['anon', 'authenticated', 'service_role bypassrls'])
      await pool.query(`do $$ begin create role ${role}; exception when duplicate_object then null; end $$`)
    // Like in a Supabase project: these roles get rights on everything new in `public`
    await pool.query(`
      alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
      alter default privileges in schema public grant all on functions to anon, authenticated, service_role`)
    await pool.query(table)
    await pool.query(supabase)
  })
  afterAll(async () => {
    await pool?.end()
    await admin?.query(`drop database if exists ${database}`)
    await admin?.end()
  })

  runEventStoreSuite('postgresEventStore', async (leaseSeconds) => {
    const postgresEventStore = await recipe.store('postgresEventStore')
    return postgresEventStore((sql: string, values: unknown[]) => pool.query(sql, values), leaseSeconds)
  })

  runEventStoreSuite('supabaseEventStore', async (leaseSeconds) => {
    const { createClient } = await importClient('@supabase/supabase-js')
    const supabaseEventStore = await recipe.store('supabaseEventStore')
    return supabaseEventStore(createClient('http://127.0.0.1', 'service-role', { global: { fetch: supabaseApi(pool) } }), leaseSeconds)
  })

  it('rejects when the database refuses the claim', async () => {
    const { createClient } = await importClient('@supabase/supabase-js')
    const store = (await recipe.store('supabaseEventStore'))(createClient('http://127.0.0.1', 'service-role', { global: { fetch: supabaseApi(pool) } }), 300)

    await expect(store.claim({ key: 'platform:evt_1', token: 'not a uuid' } as never)).rejects.toThrow(/uuid/)
  })

  it.each(['anon', 'authenticated'])('gives %s no access', async (role) => {
    const client = await pool.connect()
    try {
      await client.query(`set role ${role}`)
      await expect(client.query('select * from stripe_events')).rejects.toMatchObject({ code: '42501' })
      await expect(client.query('select claim_stripe_event(\'platform:evt_1\', gen_random_uuid())')).rejects.toMatchObject({ code: '42501' })
    }
    finally {
      await client.query('reset role')
      client.release()
    }
  })

  it('cleans up only finished events that are older than 30 days', async () => {
    await pool.query(`
      insert into stripe_events (event_key, status, claim_token, leased_until, completed_at) values
        ('old', 'done', gen_random_uuid(), now(), now() - interval '31 days'),
        ('recent', 'done', gen_random_uuid(), now(), now() - interval '29 days'),
        ('running', 'processing', gen_random_uuid(), now() - interval '31 days', null)`)

    await pool.query(cleanUp)

    const { rows } = await pool.query('select event_key from stripe_events where event_key in (\'old\', \'recent\', \'running\') order by 1')
    expect(rows).toEqual([{ event_key: 'recent' }, { event_key: 'running' }])
  })
})
