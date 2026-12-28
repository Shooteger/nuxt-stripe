<template>
  <header>
    <strong>Print shop</strong>
    <nav>
      <NuxtLink to="/">Shop</NuxtLink>
      <NuxtLink to="/payment">Payment Element</NuxtLink>
      <NuxtLink to="/connect">Seller account</NuxtLink>
      <NuxtLink to="/webhooks">Webhooks</NuxtLink>
    </nav>
  </header>
  <main>
    <NuxtPage />
  </main>
</template>

<style>
:root {
  color-scheme: light dark;
  font-family: system-ui, sans-serif;
  line-height: 1.5;
}

body {
  margin: 0 auto;
  max-width: 46rem;
  padding: 1rem;
}

header,
nav {
  display: flex;
  flex-wrap: wrap;
  gap: 1rem;
}

header {
  border-bottom: 1px solid #8886;
  padding-bottom: 1rem;
}

button {
  font: inherit;
  margin: 0 0.5rem 0.5rem 0;
  padding: 0.4rem 0.9rem;
}

.element {
  border: 1px solid #8886;
  border-radius: 0.5rem;
  margin: 1rem 0;
  padding: 1rem;
}

.element:empty {
  display: none;
}

.scroll {
  overflow-x: auto;
}

table {
  border-collapse: collapse;
  width: 100%;
}

td,
th {
  border-bottom: 1px solid #8886;
  padding: 0.3rem 0.5rem 0.3rem 0;
  text-align: left;
}
</style>
