import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";
import { setup, fetch } from "@nuxt/test-utils";

// Up to v3.0.0 the composable came in through `imports:dirs`, which Nuxt skips here: the page
// answered 500 with "useClientStripe is not defined"
describe("with imports.scan disabled", async () => {
  await setup({
    rootDir: fileURLToPath(new URL("./fixtures/basic", import.meta.url)),
    nuxtConfig: { imports: { scan: false } },
  });

  it("still auto-imports useClientStripe and useServerStripe", async () => {
    const page = await fetch("/");
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Other component using stripe");

    const api = await fetch("/api/auto-import");
    expect(api.status).toBe(200);
  });
});
