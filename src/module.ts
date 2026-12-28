import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  addImports,
  addNitroPlugin,
  addPlugin,
  addRendererPlugin,
  addServerImports,
  addTypeTemplate,
  createResolver,
  defineNuxtModule,
  extendViteConfig,
  resolveServerVariant,
  useLogger,
} from "@nuxt/kit";
import type { NuxtModule } from "@nuxt/schema";
import { createDefu } from "defu";
import type Stripe from "stripe";
import type { StripeConstructorOptions } from "@stripe/stripe-js";
import { version } from "../package.json";
import { NuxtStripeError, stripeMessage } from "./runtime/errors.ts";
import type { StripeErrorCode, StripeWarning } from "./runtime/errors.ts";
import { isPublishableKey, isWebhookSecret, isWrongSecretKey, modeMismatch } from "./runtime/utils/keys.ts";
import { findPublicSecret, findSecret, redactSecrets } from "./runtime/utils/secretKey.ts";
import { setupDevtools } from "./devtools/index.ts";
import { setupSecurity } from "./security.ts";
import { findWebhookRoutes } from "./webhook-routes.ts";

export interface ModuleOptions {
  server: {
    secretKey?: string;
    /** Options of the Stripe client. For a connected account use `useServerStripe(event, { stripeAccount })` */
    options?: Omit<NonNullable<ConstructorParameters<typeof Stripe>[1]>, "stripeAccount" | "stripeContext">;
    /**
     * Signing secrets of your webhook endpoints by name. `platform` and `connect` are predefined, so
     * NUXT_STRIPE_WEBHOOK_SECRETS_PLATFORM and NUXT_STRIPE_WEBHOOK_SECRETS_CONNECT work. Any other
     * name needs an entry here (may be `''`), otherwise its env variable is not read.
     */
    webhookSecrets?: Record<string, string>;
  };
  client: {
    publishableKey?: string;
    options?: StripeConstructorOptions;
    /**
     * - `mounted`: when the first component that uses it is mounted
     * - `manual`: with `loadStripe()`
     * - `global`: on every page, which Stripe recommends for its fraud detection
     * @default 'mounted'
     */
    load?: "mounted" | "manual" | "global";
    /** `false` turns off the signals that Stripe.js collects for fraud detection, e.g. without consent */
    advancedFraudSignals?: boolean;
    /** @deprecated Use `load: 'manual'`. Removed in 5.0 */
    manualClientLoad?: boolean;
  };
  /** `'auto'` changes the config of nuxt-security and nuxt-csurf, `false` silences the hint */
  security?: "auto" | false;
}

type ServerConfig = ModuleOptions["server"];
type ClientConfig = ModuleOptions["client"];

// Merges runtimeConfig (first argument, wins) over the module options:
// - an empty string does not override a value, so the usual `runtimeConfig: { stripe: { secretKey: '' } }`
//   placeholder for NUXT_STRIPE_SECRET_KEY keeps a key given in the module options
// - arrays are replaced instead of concatenated (defu's default would duplicate entries)
const mergeConfig = createDefu((object, key, value) => {
  if (value === "" && object[key]) {
    return true;
  }
  if (Array.isArray(object[key]) && Array.isArray(value)) {
    (object as Record<PropertyKey, unknown>)[key] = value;
    return true;
  }
});

// The oldest major version that works, and the newest one that is tested. Newer ones are allowed (see
// `peerDependencies`) and only cause a warning: a new version of Stripe must not block an app.
const STRIPE_MAJORS = {
  "stripe": { oldest: 20, tested: 23 },
  "@stripe/stripe-js": { oldest: 9, tested: 10 },
};

// Not `require('<id>/package.json')`: stripe does not export that file
function installedVersion(id: string, rootDir: string): string | undefined {
  for (const dir of createRequire(`${rootDir}/`).resolve.paths(id) ?? []) {
    try {
      return JSON.parse(readFileSync(join(dir, id, "package.json"), "utf8")).version;
    } catch {
      // Not in this node_modules
    }
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object") return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

// Deletes everything JSON cannot carry (functions, symbols, bigints, class instances) from a
// config object, in place, and returns the paths that were removed
function stripUnserializable(target: Record<string, unknown>, path: string): string[] {
  const removed: string[] = [];
  for (const [name, value] of Object.entries(target)) {
    const here = path ? `${path}.${name}` : name;
    if (value === null || value === undefined || ["string", "number", "boolean"].includes(typeof value)) {
      continue;
    }
    if (isPlainObject(value)) {
      removed.push(...stripUnserializable(value, here));
    } else if (Array.isArray(value) && value.every(item => item === null || ["string", "number", "boolean"].includes(typeof item) || isPlainObject(item))) {
      value.forEach((item, index) => {
        if (isPlainObject(item)) removed.push(...stripUnserializable(item, `${here}[${index}]`));
      });
    } else {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete target[name];
      removed.push(here);
    }
  }
  return removed;
}

const module: NuxtModule<ModuleOptions> = defineNuxtModule<ModuleOptions>({
  meta: {
    name: "@shooteger/nuxt-stripe",
    version,
    configKey: "stripe",
    compatibility: {
      nuxt: "^3.21.0 || ^4.0.0 || ^5.0.0-0",
    },
  },
  defaults: {
    server: { secretKey: '', options: {}, webhookSecrets: { platform: '', connect: '' } },
    // Without `load`: a default would hide whether the app has set it, see `manualClientLoad` below
    client: { publishableKey: '', options: {}, advancedFraudSignals: true },
  },
  async setup(options, nuxt) {
    const { resolve } = createResolver(import.meta.url);
    const logger = useLogger("@shooteger/nuxt-stripe");

    const warnings: StripeWarning[] = [];
    function warn(code: StripeErrorCode, details?: Record<string, string>) {
      const message = stripeMessage(code, details);
      warnings.push({ code, message });
      logger.warn(message);
    }

    // Written through untyped views: the RuntimeConfig type Nuxt generates for the consuming app
    // is derived from that app's config, so assigning to it directly does not type-check there.
    const publicConfig = nuxt.options.runtimeConfig.public as Record<string, unknown>;
    const privateConfig = nuxt.options.runtimeConfig as Record<string, unknown>;

    // The public runtime config is sent to every visitor: refuse to build with a secret key anywhere
    // in it. Before merging, so the error names the place the key is really in.
    const optionsSecret = findSecret(options.client, "stripe.client");
    const configSecret = findPublicSecret(publicConfig);
    const secretPath = optionsSecret ?? (configSecret && `runtimeConfig.public.${configSecret}`);
    if (secretPath) throw new NuxtStripeError("NUXT_STRIPE_B001", { found: secretPath });

    // The name used by v1 and @unlok-co/nuxt-stripe. Ignoring it would leave the app without a key
    const removed = Object.entries({
      "stripe.server.key": options.server,
      "stripe.client.key": options.client,
      "runtimeConfig.stripe.key": privateConfig.stripe,
      "runtimeConfig.public.stripe.key": publicConfig.stripe,
    }).filter(([, config]) => isPlainObject(config) && "key" in config);
    if (removed.length) {
      throw new NuxtStripeError("NUXT_STRIPE_B005", { found: removed.map(([path]) => path).join(", ") });
    }

    const clientConfig = mergeConfig(
      (publicConfig.stripe ?? {}) as Partial<ClientConfig>,
      options.client
    ) as ClientConfig;
    publicConfig.stripe = clientConfig;

    // This place is sent to every visitor. Only a publishable key may be in it: the check above
    // knows the secrets of Stripe, not a secret of another kind or a key with a typo in front
    if (clientConfig.publishableKey && !isPublishableKey(clientConfig.publishableKey)) {
      throw new NuxtStripeError("NUXT_STRIPE_B011");
    }

    const { manualClientLoad } = clientConfig;
    delete clientConfig.manualClientLoad;
    clientConfig.load ||= manualClientLoad ? "manual" : "mounted";
    if (manualClientLoad !== undefined) warn("NUXT_STRIPE_B006");

    const serverConfig = mergeConfig(
      (privateConfig.stripe ?? {}) as Partial<ServerConfig>,
      options.server
    ) as ServerConfig;
    privateConfig.stripe = serverConfig;

    if (isWrongSecretKey(serverConfig.secretKey)) {
      throw new NuxtStripeError("NUXT_STRIPE_B002");
    }

    // Keys that only exist in the environment of the running server are checked by the guard below
    const mismatch = modeMismatch(serverConfig.secretKey, clientConfig.publishableKey);
    if (mismatch) warn("NUXT_STRIPE_B003", mismatch);

    for (const name of ["stripeAccount", "stripeContext"]) {
      if (serverConfig.options && name in serverConfig.options) {
        throw new NuxtStripeError("NUXT_STRIPE_B007", { found: `stripe.server.options.${name}` });
      }
    }

    for (const [name, secret] of Object.entries(serverConfig.webhookSecrets ?? {})) {
      const isValid = typeof secret === "string" && (!secret.trim() || isWebhookSecret(secret));
      if (!isValid || !/^[a-z][A-Za-z0-9]*$/.test(name)) {
        throw new NuxtStripeError("NUXT_STRIPE_B008", { found: redactSecrets(name) });
      }
    }

    // Runtime config is serialized as JSON into the server bundle: functions vanish and class
    // instances (httpClient, httpAgent, ...) turn into plain objects that break the Stripe client
    // on its first request. Remove them here, so what the warning says is what happens.
    const dropped = serverConfig.options ? stripUnserializable(serverConfig.options as Record<string, unknown>, "") : [];
    if (dropped.length) {
      warn("NUXT_STRIPE_B004", { dropped: dropped.join(", ") });
    }

    const runtimeDir = fileURLToPath(new URL("./runtime", import.meta.url));
    nuxt.options.build.transpile.push(runtimeDir);

    const installed = {
      "stripe": installedVersion("stripe", nuxt.options.rootDir),
      "@stripe/stripe-js": installedVersion("@stripe/stripe-js", nuxt.options.rootDir),
    };
    for (const id of ["stripe", "@stripe/stripe-js"] as const) {
      const major = Number.parseInt(installed[id] ?? "");
      const { oldest, tested } = STRIPE_MAJORS[id];
      if (major < oldest) warn("NUXT_STRIPE_B010", { [id]: `${installed[id]} is installed, ${oldest} or newer is needed` });
      if (major > tested) warn("NUXT_STRIPE_B012", { [id]: `${installed[id]} is installed, tested up to ${tested}` });
    }

    // Pre-bundle Stripe.js in dev: Vite otherwise discovers it on the first useClientStripe() call
    // and reloads the page. Only when it is installed, it is an optional peer dependency.
    if (installed["@stripe/stripe-js"]) {
      extendViteConfig((config) => {
        const include = ((config.optimizeDeps ??= {}).include ??= []);
        if (!include.includes("@stripe/stripe-js/pure")) include.push("@stripe/stripe-js/pure");
      });
    }

    // Not through the `imports:dirs` hook: Nuxt skips that one with `imports: { scan: false }`
    addImports([
      { name: "useClientStripe", from: resolve(runtimeDir, "composables/useClientStripe") },
      { name: "useStripeElements", from: resolve(runtimeDir, "composables/useStripeElements") },
      { name: "classifyStripeError", from: resolve(runtimeDir, "utils/classifyStripeError") },
    ]);

    if (clientConfig.load === "global") {
      addPlugin({ src: resolve(runtimeDir, "plugins/stripe.client"), mode: "client" });
    }

    // Server files exist twice: `nuxt` imports from nuxt/server (Nuxt 5, Nuxt 4 with Nitro 3),
    // `nitro2` from nitropack/runtime (Nuxt 3, Nuxt 4 by default). Kit picks the one that fits.
    const server = (path: string) => resolve(runtimeDir, "server", path);

    // Registered on nuxt.options.alias (not only in Nitro) so the alias also lands in every
    // generated tsconfig — Nuxt 4's app tsconfig type-checks server routes for typed $fetch.
    const serverEntry = resolveServerVariant({ nuxt: server("services"), nitro2: server("legacy") });
    if (serverEntry) nuxt.options.alias["#stripe/server"] = serverEntry;

    const serverImports = {
      useServerStripe: "useServerStripe",
      createServerStripe: "createServerStripe",
      defineStripeWebhook: "defineStripeWebhook",
      retryLater: "defineStripeWebhook",
      createStripeOnboardingLink: "connect",
      getStripeAccountState: "connect",
      defineStripeAccountSession: "connect",
    };
    addServerImports([
      ...Object.entries(serverImports).map(([name, file]) => ({
        name,
        from: { nuxt: server(`services/${file}`), nitro2: server(`legacy/${file}`) },
      })),
      { name: "classifyStripeError", from: resolve(runtimeDir, "utils/classifyStripeError") },
    ]);

    // Covers what the check above cannot see: a secret key in a NUXT_PUBLIC_* variable of the server.
    // Both registrations are needed:
    // - as a Nitro plugin it stops the server at startup, but @nuxt/kit 4.7 skips Nitro plugins on
    //   Nuxt 5 with nitropack, and a secret key would be rendered into every page
    // - as a renderer plugin it covers every host that renders pages: they answer 500 instead
    const guard = server("services/publishableKeyGuard");
    const legacyGuard = server("legacy/publishableKeyGuard");
    addNitroPlugin({ nitro3: guard, nitro2: legacyGuard });
    addRendererPlugin({ nuxt: guard, nitro2: legacyGuard });

    // Nitro 2 types its hooks in the first module, `useServerHooks()` of Nuxt in the second one
    const hooks = Object.entries({
      "stripe:client": "StripeClientHook",
      "stripe:request": "StripeRequestHook",
      "stripe:webhook": "StripeWebhookHook",
      "stripe:webhook:error": "StripeWebhookErrorHook",
    }).map(([name, type]) => `    '${name}': (payload: import('${resolve(runtimeDir, "types")}').${type}) => void | Promise<void>`).join("\n");
    addTypeTemplate({
      filename: "types/nuxt-stripe.d.ts",
      getContents: () => `declare module 'nitropack/types' {
  interface NitroRuntimeHooks {
${hooks}
  }
}

declare module 'nuxt/schema' {
  interface NuxtServerHooks {
${hooks}
  }
}

export {}
`,
    }, { nitro: true, nuxt: true });

    // Every module has registered its handlers and set its options by then
    nuxt.hook("modules:done", async () => {
      warnings.push(...setupSecurity(nuxt, options, await findWebhookRoutes(nuxt), logger));
    });

    if (nuxt.options.dev) {
      addNitroPlugin({ nitro3: server("services/devtools"), nitro2: server("legacy/devtools") });
      setupDevtools(nuxt, warnings, logger, installed["@stripe/stripe-js"]);
    }
  },
});

export default module;

export * from "./types.ts"
