import { fileURLToPath } from "node:url";
import { afterAll, describe, it, expect } from "vitest";
import { setup, $fetch, fetch, startServer, getServerLogs } from "@nuxt/test-utils";
import type { NuxtConfig } from "@nuxt/schema";
import { version } from "../package.json";
import { startStripeServer } from "./utils/stripeServer";

describe("@shooteger/nuxt-stripe Module", async () => {
  const stripeApi = await startStripeServer();
  afterAll(() => stripeApi.close());
  const { host, port, protocol } = stripeApi.options;

  await setup({
    rootDir: fileURLToPath(new URL("./fixtures/basic", import.meta.url)),
    nuxtConfig: { stripe: { server: { options: { host, port, protocol } } } } as NuxtConfig,
  });

  describe("SSR", () => {
    it("renders the page without errors", async () => {
      const response = await fetch("/");
      const html = await response.text();

      expect(response.status).toBe(200);
      expect(html).toContain("<!DOCTYPE html>");
      expect(html).toContain("Nuxt Stripe module test");
      expect(html).not.toContain("Error");
    });

    it("includes nuxt hydration payload", async () => {
      const html = await $fetch<string>("/");

      expect(html).toContain("__NUXT__");
      expect(html).toContain("data-nuxt-data");
    });

    it("injects public stripe runtime config", async () => {
      const html = await $fetch<string>("/");

      expect(html).toContain("pk_test123");
    });

    it("never sends the secret key to the browser", async () => {
      const html = await $fetch<string>("/");

      expect(html).not.toContain("sk_test123");
    });
  });

  describe("Client composable", () => {
    it("auto-imports useClientStripe and renders correctly", async () => {
      const html = await $fetch<string>("/");

      expect(html).toContain("Nuxt Stripe module test");
    });

    it("works in multiple components simultaneously", async () => {
      const html = await $fetch<string>("/");

      expect(html).toContain("Nuxt Stripe module test");
      expect(html).toContain("Other component using stripe");
    });
  });

  describe("Server composable", () => {
    it("returns a functional Stripe instance", async () => {
      const response = await $fetch<{ status: number; version: string }>("/api/stripe");

      expect(response.status).toBe(200);
      expect(response.version).toBeDefined();
    });

    it("returns a valid Stripe version string", async () => {
      const response = await $fetch<{ status: number; version: string }>("/api/stripe");

      expect(response.version).toMatch(/^\d+\.\d+\.\d+$/);
    });

    it("returns the same instance for repeated calls within one request", async () => {
      const response = await $fetch<{ sameInstanceInRequest: boolean }>("/api/stripe");

      expect(response.sameInstanceInRequest).toBe(true);
    });

    it("passes server options from the module config to stripe-node", async () => {
      const response = await $fetch<{ maxNetworkRetries: number }>("/api/stripe");

      expect(response.maxNetworkRetries).toBe(3);
    });

    it("is auto-imported in server routes", async () => {
      const response = await $fetch<{ version: string; sameInstance: boolean }>("/api/auto-import");

      expect(response.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(response.sameInstance).toBe(true);
    });
  });

  describe("Payment API", () => {
    it("does not create a payment for a GET request, which a cache could answer for every visitor", async () => {
      const response = await fetch("/api/create-payment-intent");

      // No route answers: Nuxt renders the app instead, which has no pages in this fixture
      expect(response.headers.get("content-type")).toContain("text/html");
      expect(await response.text()).not.toContain("clientSecret");
      expect(stripeApi.requests).toEqual([]);
    });

    it("sends the configured secret key and keeps the Stripe error on the server", async () => {
      const error = { type: "invalid_request_error", message: "Invalid API Key provided (local mock)" };
      stripeApi.reply = () => ({ status: 401, body: { error } });
      const response = await $fetch<{ clientSecret: string | null; error: unknown }>("/api/create-payment-intent", { method: "POST" });

      expect(response).toEqual({ clientSecret: null, error: "Could not create the payment" });
      expect(stripeApi.requests).toMatchObject([
        { method: "POST", url: "/v1/payment_intents", headers: { authorization: "Bearer sk_test123" } },
      ]);
      await expect.poll(() => getServerLogs().join("\n")).toContain(error.message);
    });
  });

  describe("Module configuration", () => {
    it("applies server key from module options", async () => {
      const response = await $fetch("/api/stripe");

      expect(response).toBeDefined();
      expect(response).toHaveProperty("version");
    });

    it("applies client key from module options", async () => {
      const html = await $fetch<string>("/");

      expect(html).toContain("pk_test123");
    });
  });

  describe("Module definition", () => {
    it("exposes its meta (type exports are checked in test/types/exports.test-d.ts)", async () => {
      const { default: mod } = await import("../src/module");

      expect(await mod.getMeta?.()).toMatchObject({
        name: "@shooteger/nuxt-stripe",
        configKey: "stripe",
        version,
      });
    });
  });

  // Restarts the built server with other env vars; keep this block last
  describe("Runtime env overrides (NUXT_* variables)", () => {
    it("uses NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY at runtime without a rebuild", async () => {
      await startServer({ env: { NUXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_from_env" } });
      const html = await $fetch<string>("/");

      expect(html).toContain("pk_test_from_env");
      expect(html).not.toContain("pk_test123");
    });

    it("answers 500 with an actionable log line when the secret key is empty", async () => {
      await startServer({ env: { NUXT_STRIPE_SECRET_KEY: "" } });
      const response = await fetch("/api/stripe");

      expect(response.status).toBe(500);
      await expect.poll(() => getServerLogs().join("\n")).toContain("NUXT_STRIPE_SECRET_KEY");
    });
  });
});
