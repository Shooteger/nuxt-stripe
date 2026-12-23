<script setup lang="ts">
const { mode } = useRuntimeConfig().public
const pages = useRouter().getRoutes().map(route => route.path).filter(path => path !== '/old')
// Only the hybrid app has the redirect
if (mode === 'hybrid') pages.push('/old')
</script>

<template>
  <div>
    <nav>
      <NuxtLink
        v-for="page in pages"
        :key="page"
        :to="page"
      >
        {{ page }}
      </NuxtLink>
    </nav>
    <NuxtPage />
  </div>
</template>
