export default {
  modules: ['../../../src/module'],
  // The key of the environment has to win over this one
  stripe: { server: { secretKey: 'sk_test_from_the_config' } },
}
