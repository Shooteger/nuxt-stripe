export default defineNuxtConfig({
  modules: ["../src/module"],
  devtools: { enabled: true },
  stripe: {
    client: {
      load: 'manual',
    },
    server: {},
  },
  compatibilityDate: "2026-05-22",
});
