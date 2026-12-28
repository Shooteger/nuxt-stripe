<script setup lang="ts">
const { data: log, refresh } = await useFetch('/api/webhook-log')

const types = ['payment_intent.succeeded', 'checkout.session.completed', 'account.updated', 'charge.refunded']
const type = ref(types[0])

async function send(how: 'once' | 'twice' | 'forged') {
  await fetch('/__fake-stripe/events', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: type.value, how }),
  })
  await refresh()
}
</script>

<template>
  <section>
    <h1>Webhooks</h1>
    <p>
      Sends a signed test event to <code>/api/webhooks/stripe</code>. The same event a second time is a
      <code>duplicate</code>, because the route has a store.
    </p>
    <p>
      <select v-model="type" aria-label="Event type">
        <option v-for="name in types" :key="name">{{ name }}</option>
      </select>
    </p>
    <p>
      <button @click="send('once')">Send</button>
      <button @click="send('twice')">Send twice</button>
      <button @click="send('forged')">Send with a wrong signature</button>
      <button @click="refresh()">Reload</button>
    </p>

    <div class="scroll">
    <table>
      <thead>
        <tr><th>Type</th><th>Secret</th><th>Account</th><th>Outcome</th><th>Status</th></tr>
      </thead>
      <tbody>
        <tr v-for="(entry, index) in log" :key="index">
          <td>{{ entry.type ?? 'unknown' }}</td>
          <td>{{ entry.source }}</td>
          <td>{{ entry.account }}</td>
          <td>{{ entry.outcome }}</td>
          <td>{{ entry.status }}</td>
        </tr>
      </tbody>
    </table>
    </div>
  </section>
</template>
