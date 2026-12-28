# Event store with Postgres

Stripe can send the same event more than once, also at the same time. With a `store`, `defineStripeWebhook` runs your handler for one delivery only and answers the others itself.

The guarantee is **at least once**: when the server dies after your handler has done its work and before the event is marked as done, the handler runs again. So write handlers that can run twice, for example `update orders set paid_at = now() where id = $1 and paid_at is null`.

Using Supabase? Create the table below, then continue with [Supabase](#supabase).

## Table

```sql
create table stripe_events (
  event_key    text primary key,
  status       text not null default 'processing' check (status in ('processing', 'done')),
  claim_token  uuid not null,
  leased_until timestamptz not null,
  created_at   timestamptz not null default now(),
  completed_at timestamptz
);
```

## Store

`query` is the only thing the store needs from your database client.

```ts
// file: server/utils/postgresEventStore.ts
import type { StripeEventStore } from '@shooteger/nuxt-stripe'

type Query = (sql: string, values: unknown[]) => Promise<{ rows: { result: 'run' | 'done' | 'busy' }[] }>

export function postgresEventStore(query: Query, leaseSeconds = 300): StripeEventStore {
  return {
    async claim({ key, token }) {
      const { rows } = await query(`
        with claimed as (
          insert into stripe_events as s (event_key, claim_token, leased_until)
          values ($1, $2, now() + make_interval(secs => $3))
          on conflict (event_key) do update
            set claim_token = excluded.claim_token, leased_until = excluded.leased_until
            where s.status = 'processing' and s.leased_until < now()
          returning s.event_key
        )
        select case
          when exists (select 1 from claimed) then 'run'
          when (select status from stripe_events where event_key = $1) = 'done' then 'done'
          else 'busy'
        end as result`, [key, token, leaseSeconds])
      return rows[0]!.result
    },
    async complete({ key, token }) {
      await query(`
        update stripe_events set status = 'done', completed_at = now()
        where event_key = $1 and claim_token = $2 and status = 'processing'`, [key, token])
    },
    async release({ key, token }) {
      await query(`
        delete from stripe_events
        where event_key = $1 and claim_token = $2 and status = 'processing'`, [key, token])
    },
  }
}
```

## Use it

With [`pg`](https://node-postgres.com):

```ts
// server/api/webhooks/stripe.post.ts
import { Pool } from 'pg'
import { defineStripeWebhook } from '#stripe/server'
import { postgresEventStore } from '../../utils/postgresEventStore'

const pool = new Pool({ connectionString: process.env.DATABASE_URL })

export default defineStripeWebhook({
  secrets: ['platform'],
  store: postgresEventStore((sql, values) => pool.query(sql, values)),
  on: {
    'payment_intent.succeeded': async (event) => {
      // …
    },
  },
})
```

## Supabase

Create the table above, then run this. The claim is a function, because the Supabase client cannot send the statement itself. Only the service role may use the table and the function.

```sql
create function claim_stripe_event(p_key text, p_token uuid, p_lease_seconds integer default 300)
returns text language sql volatile set search_path = '' as $$
  with claimed as (
    insert into public.stripe_events as s (event_key, claim_token, leased_until)
    values (p_key, p_token, now() + make_interval(secs => p_lease_seconds))
    on conflict (event_key) do update
      set claim_token = excluded.claim_token, leased_until = excluded.leased_until
      where s.status = 'processing' and s.leased_until < now()
    returning s.event_key
  )
  select case
    when exists (select 1 from claimed) then 'run'
    when (select status from public.stripe_events where event_key = p_key) = 'done' then 'done'
    else 'busy'
  end
$$;

alter table stripe_events enable row level security;
revoke all on table stripe_events from anon, authenticated;
grant select, insert, update, delete on table stripe_events to service_role;

revoke execute on function claim_stripe_event from public, anon, authenticated;
grant execute on function claim_stripe_event to service_role;
```

```ts
// file: server/utils/supabaseEventStore.ts
import type { SupabaseClient } from '@supabase/supabase-js'
import type { StripeEventStore } from '@shooteger/nuxt-stripe'

/** Needs a client with the service role */
export function supabaseEventStore(supabase: SupabaseClient, leaseSeconds = 300): StripeEventStore {
  return {
    async claim({ key, token }) {
      const { data } = await supabase
        .rpc('claim_stripe_event', { p_key: key, p_token: token, p_lease_seconds: leaseSeconds })
        .throwOnError()
      return data
    },
    async complete({ key, token }) {
      await supabase.from('stripe_events')
        .update({ status: 'done', completed_at: new Date().toISOString() })
        .match({ event_key: key, claim_token: token, status: 'processing' })
        .throwOnError()
    },
    async release({ key, token }) {
      await supabase.from('stripe_events')
        .delete()
        .match({ event_key: key, claim_token: token, status: 'processing' })
        .throwOnError()
    },
  }
}
```

With [`@nuxtjs/supabase`](https://supabase.nuxtjs.org) the client comes from the request, so `store` is a function:

```ts
// server/api/webhooks/stripe.post.ts
import { serverSupabaseServiceRole } from '#supabase/server'
import { defineStripeWebhook } from '#stripe/server'
import { supabaseEventStore } from '../../utils/supabaseEventStore'

export default defineStripeWebhook({
  secrets: ['platform'],
  store: event => supabaseEventStore(serverSupabaseServiceRole(event)),
  on: {
    'payment_intent.succeeded': async (event) => {
      // …
    },
  },
})
```

## Clean up

Once a day, for example with `pg_cron` or a Nitro task. Stripe can send an event again for up to 30 days, when somebody resends it by hand.

```sql
delete from stripe_events where completed_at < now() - interval '30 days';
```

## Good to know

- **Lease.** A delivery owns the event for 300 seconds. When the server dies in the handler, the next delivery after that time runs it. Pass a longer lease when a handler can take longer than that.
- **Several routes** can share the table. The key contains the name of the signing secret, so give each route its own secret name in `secrets`, also locally, and do not rename a secret while its events can still be sent again.
- **Tested with** Postgres 17 and `pg` 8. The Supabase part was tested with `@supabase/supabase-js` 2 against Postgres 17 with Supabase's roles, not against a Supabase project.
