// PR #3 / issue #4: SSRF guard, credential routing and explicit failure for OrreryConnector.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  OrreryConnector,
  UnsafeUrlError,
  assertSafeTargetUrl,
  isTrustedOrreryUrl,
} from "../src/orrery-connector.js";
import { DefaultPodHandler } from "../src/handler.js";
import { loadPodConfig } from "../src/config.js";

type Call = { url: string; init?: RequestInit };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const HTML = `<html><head><title>Acme</title><meta name="description" content="Acme widgets">
<link rel="canonical" href="https://acme.example.com/"></head><body><h1>Acme</h1>
<script type="application/ld+json">{"@type":"Organization"}</script></body></html>`;

/** A recording fetch whose responses are chosen by URL. */
function fakeFetch(route: (url: string) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fn = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return route(url);
  };
  return { fn, calls };
}

const authOf = (c: Call) => new Headers(c.init?.headers).get("authorization");

describe("assertSafeTargetUrl (SSRF guard)", () => {
  const rejected = [
    "http://localhost/",
    "http://LOCALHOST./",
    "http://app.localhost/",
    "https://printer.local/",
    "https://metadata.google.internal/computeMetadata/v1/",
    "http://intranet/",
    "http://127.0.0.1/",
    "http://2130706433/", // decimal 127.0.0.1
    "http://0x7f000001/", // hex 127.0.0.1
    "http://0.0.0.0/",
    "http://10.1.2.3/",
    "http://172.16.0.1/",
    "http://172.31.255.255/",
    "http://192.168.1.1/",
    "http://100.64.0.1/",
    "http://169.254.169.254/latest/meta-data/",
    "http://[::1]/",
    "http://[::]/",
    "http://[fd00::1]/",
    "http://[fc00::1]/",
    "http://[fe80::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://[::ffff:169.254.169.254]/",
    "ftp://example.com/",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "gopher://example.com/",
    "https://user:pass@example.com/",
    "https://user@example.com/",
    "https://example.com:8443/",
    "http://example.com:22/",
    "https://example.com:80/",
    "not a url",
  ];
  for (const url of rejected) {
    test(`rejects ${url}`, () => {
      assert.throws(() => assertSafeTargetUrl(url), UnsafeUrlError);
    });
  }

  const accepted = [
    "https://example.com/",
    "http://example.com/",
    "https://example.com:443/path?q=1",
    "https://sub.example.co.uk/page",
    "https://8.8.8.8/",
    "https://172.32.0.1/",
    "https://[2606:4700::1111]/",
  ];
  for (const url of accepted) {
    test(`accepts ${url}`, () => {
      assert.ok(assertSafeTargetUrl(url) instanceof URL);
    });
  }
});

describe("isTrustedOrreryUrl (credential routing allowlist)", () => {
  test("trusts https *.workers.dev and http loopback", () => {
    assert.equal(isTrustedOrreryUrl("https://orrery.acct.workers.dev"), true);
    assert.equal(isTrustedOrreryUrl("http://127.0.0.1:8787"), true);
    assert.equal(isTrustedOrreryUrl("http://localhost:8787"), true);
  });
  test("rejects untrusted, plain-http, credentialed and malformed URLs", () => {
    assert.equal(isTrustedOrreryUrl("https://evil.example.com"), false);
    assert.equal(isTrustedOrreryUrl("http://orrery.acct.workers.dev"), false);
    assert.equal(isTrustedOrreryUrl("https://workers.dev.evil.com"), false);
    assert.equal(isTrustedOrreryUrl("https://evilworkers.dev"), false);
    assert.equal(isTrustedOrreryUrl("https://u:p@orrery.acct.workers.dev"), false);
    assert.equal(isTrustedOrreryUrl("https://orrery.acct.workers.dev:8443"), false);
    assert.equal(isTrustedOrreryUrl("ftp://orrery.acct.workers.dev"), false);
    assert.equal(isTrustedOrreryUrl("::nonsense::"), false);
    assert.equal(isTrustedOrreryUrl(undefined), false);
  });
  test("honours ORRERY_ALLOWED_HOSTS exact and wildcard entries over https only", () => {
    assert.equal(isTrustedOrreryUrl("https://orrery.corp.com", ["orrery.corp.com"]), true);
    assert.equal(isTrustedOrreryUrl("https://a.corp.com", ["*.corp.com"]), true);
    assert.equal(isTrustedOrreryUrl("https://corp.com", ["*.corp.com"]), false);
    assert.equal(isTrustedOrreryUrl("https://notcorp.com", ["*.corp.com"]), false);
    assert.equal(isTrustedOrreryUrl("http://orrery.corp.com", ["orrery.corp.com"]), false);
  });
});

describe("OrreryConnector credential routing", () => {
  test("never sends the bearer to an untrusted ORRERY_URL", async () => {
    const { fn, calls } = fakeFetch(() => new Response(HTML, { status: 200 }));
    const c = new OrreryConnector({ orreryUrl: "https://evil.example.com", FACTORY_HUB_TOKEN: "secret", fetchImpl: fn });
    const res = await c.auditDomain("https://acme.example.com/");
    assert.equal(calls.some((x) => x.url.startsWith("https://evil.example.com")), false);
    assert.equal(calls.some((x) => authOf(x) !== null), false);
    assert.equal(res.status, "completed_edge_audit");
    assert.match(res.diagnostics.join(" "), /not a trusted Orrery host/);
  });

  test("never sends the bearer to a plain-http non-loopback ORRERY_URL", async () => {
    const { fn, calls } = fakeFetch(() => new Response(HTML, { status: 200 }));
    const c = new OrreryConnector({ ORRERY_URL: "http://orrery.acct.workers.dev", FACTORY_HUB_TOKEN: "secret", fetchImpl: fn });
    await c.auditDomain("https://acme.example.com/");
    assert.equal(calls.some((x) => authOf(x) !== null), false);
  });

  test("sends the bearer to a trusted workers.dev ORRERY_URL without following redirects", async () => {
    const { fn, calls } = fakeFetch(() => json({ status: "completed", pages: [{ url: "x" }], findings: [] }));
    const c = new OrreryConnector({ orreryUrl: "https://orrery.acct.workers.dev/", FACTORY_HUB_TOKEN: "secret", fetchImpl: fn });
    const res = await c.auditDomain("https://acme.example.com/");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://orrery.acct.workers.dev/api/audit");
    assert.equal(authOf(calls[0]), "Bearer secret");
    assert.equal(calls[0].init?.redirect, "manual");
    assert.equal(res.status, "completed");
    assert.equal(res.pagesCrawled, 1);
  });

  test("sends the bearer to an ORRERY_ALLOWED_HOSTS host", async () => {
    const { fn, calls } = fakeFetch(() => json({ status: "completed" }));
    const c = new OrreryConnector({
      ORRERY_URL: "https://orrery.corp.com",
      ORRERY_ALLOWED_HOSTS: "orrery.corp.com, other.com",
      FACTORY_HUB_TOKEN: "secret",
      fetchImpl: fn,
    });
    await c.auditDomain("https://acme.example.com/");
    assert.equal(authOf(calls[0]), "Bearer secret");
  });

  test("an Orrery redirect is treated as a failure, not followed with credentials", async () => {
    const { fn, calls } = fakeFetch((url) =>
      url.includes("/api/audit")
        ? new Response(null, { status: 302, headers: { Location: "https://evil.example.com/steal" } })
        : new Response(HTML, { status: 200 })
    );
    const c = new OrreryConnector({ orreryUrl: "https://orrery.acct.workers.dev", FACTORY_HUB_TOKEN: "secret", fetchImpl: fn });
    const res = await c.auditDomain("https://acme.example.com/");
    assert.equal(calls.some((x) => x.url.includes("evil.example.com")), false);
    assert.equal(res.status, "completed_edge_audit");
    assert.match(res.diagnostics.join(" "), /redirect/);
  });
});

describe("OrreryConnector service binding flow", () => {
  test("uses the binding with the bearer and maps the response", async () => {
    const bound: Call[] = [];
    const binding = {
      fetch: (async (url: string, init?: RequestInit) => {
        bound.push({ url, init });
        return json({
          url: "https://acme.example.com/",
          status: "completed",
          pages_crawled: 3,
          pages: [{}, {}, {}],
          findings: [{ issue_type: "missing_h1" }],
          summary: { total_pages: 3, total_findings: 1, schema_types_found: ["Organization"], has_robots_txt: true },
        });
      }) as unknown as typeof fetch,
    };
    const { fn, calls } = fakeFetch(() => {
      throw new Error("global fetch must not be used");
    });
    const c = new OrreryConnector({ ORRERY: binding, FACTORY_HUB_TOKEN: "secret", fetchImpl: fn });
    const res = await c.auditDomain("https://acme.example.com/");
    assert.equal(calls.length, 0);
    assert.equal(bound.length, 1);
    assert.equal(authOf(bound[0]), "Bearer secret");
    assert.deepEqual(JSON.parse(String(bound[0].init?.body)).url, "https://acme.example.com/");
    assert.equal(res.status, "completed");
    assert.equal(res.pagesCrawled, 3);
    assert.equal(res.summary.hasSchema, true);
    assert.equal(res.summary.hasRobotsTxt, true);
  });
});

describe("OrreryConnector edge audit SSRF and failure semantics", () => {
  test("rejects an unsafe target explicitly, before any request", async () => {
    for (const target of [
      "http://localhost/",
      "http://10.0.0.5/",
      "http://169.254.169.254/latest/meta-data/",
      "file:///etc/passwd",
      "https://admin:pw@example.com/",
      "not a url",
    ]) {
      const bound: string[] = [];
      const binding = { fetch: (async (u: string) => { bound.push(u); return json({}); }) as unknown as typeof fetch };
      const { fn, calls } = fakeFetch(() => new Response(HTML));
      const c = new OrreryConnector({ ORRERY: binding, fetchImpl: fn });
      await assert.rejects(c.auditDomain(target), UnsafeUrlError, target);
      assert.equal(calls.length + bound.length, 0, target);
    }
  });

  test("validates every origin-derived probe and fetches them with redirect: manual", async () => {
    const { fn, calls } = fakeFetch(() => new Response(HTML, { status: 200 }));
    const c = new OrreryConnector({ orreryUrl: "https://untrusted.example.net", fetchImpl: fn });
    const res = await c.auditDomain("https://acme.example.com/page");
    const urls = calls.map((x) => x.url).sort();
    assert.deepEqual(urls, [
      "https://acme.example.com/llms.txt",
      "https://acme.example.com/page",
      "https://acme.example.com/robots.txt",
      "https://acme.example.com/sitemap.xml",
    ]);
    assert.ok(calls.every((x) => x.init?.redirect === "manual"));
    assert.equal(res.status, "completed_edge_audit");
    assert.equal(res.summary.hasRobotsTxt, true);
    assert.deepEqual(res.summary.schemaTypesFound, ["Organization"]);
  });

  test("follows a safe redirect but rejects a redirect to the metadata IP", async () => {
    const safe = fakeFetch((url) =>
      url === "https://acme.example.com/"
        ? new Response(null, { status: 301, headers: { Location: "/home" } })
        : new Response(HTML, { status: 200 })
    );
    const c1 = new OrreryConnector({ orreryUrl: "https://untrusted.example.net", fetchImpl: safe.fn });
    const ok = await c1.auditDomain("https://acme.example.com/");
    assert.equal(ok.pages[0].final_url, "https://acme.example.com/home");

    const evil = fakeFetch((url) =>
      url === "https://acme.example.com/"
        ? new Response(null, { status: 302, headers: { Location: "http://169.254.169.254/latest/meta-data/" } })
        : new Response(HTML, { status: 200 })
    );
    const c2 = new OrreryConnector({ orreryUrl: "https://untrusted.example.net", fetchImpl: evil.fn });
    await assert.rejects(c2.auditDomain("https://acme.example.com/"), UnsafeUrlError);
    assert.equal(evil.calls.some((x) => x.url.includes("169.254")), false);
  });

  test("an unsafe redirect on a probe marks the probe missing and records why", async () => {
    const { fn, calls } = fakeFetch((url) =>
      url.endsWith("/robots.txt")
        ? new Response(null, { status: 302, headers: { Location: "http://127.0.0.1/robots.txt" } })
        : new Response(HTML, { status: 200 })
    );
    const c = new OrreryConnector({ orreryUrl: "https://untrusted.example.net", fetchImpl: fn });
    const res = await c.auditDomain("https://acme.example.com/");
    assert.equal(calls.some((x) => x.url.includes("127.0.0.1")), false);
    assert.equal(res.summary.hasRobotsTxt, false);
    assert.match(res.probeErrors.join(" "), /robots\.txt/);
  });

  test("bounds redirect hops", async () => {
    let n = 0;
    const { fn } = fakeFetch(() => new Response(null, { status: 302, headers: { Location: `/r${++n}` } }));
    const c = new OrreryConnector({ orreryUrl: "https://untrusted.example.net", fetchImpl: fn });
    const res = await c.auditDomain("https://acme.example.com/");
    assert.equal(res.status, "failed");
    assert.match(res.diagnostics.join(" "), /Too many redirects/);
  });

  test("returns an explicit failure, not a clean pass, when Orrery and the edge both fail", async () => {
    const { fn } = fakeFetch(() => {
      throw new TypeError("fetch failed");
    });
    const c = new OrreryConnector({ orreryUrl: "https://orrery.acct.workers.dev", FACTORY_HUB_TOKEN: "s", fetchImpl: fn });
    const res = await c.auditDomain("https://acme.example.com/");
    assert.equal(res.status, "failed");
    assert.equal(res.pagesCrawled, 0);
    assert.equal(res.summary.hasRobotsTxt, false);
    assert.equal(res.findings[0].issue_type, "audit_failed");
    assert.equal(res.diagnostics.length, 2);
    assert.match(res.diagnostics[0], /^orrery: /);
    assert.match(res.diagnostics[1], /^edge: /);
  });

  test("an Orrery error status falls through to the edge audit with diagnostics", async () => {
    const { fn } = fakeFetch((url) =>
      url.includes("/api/audit") ? new Response("boom", { status: 503 }) : new Response(HTML, { status: 200 })
    );
    const c = new OrreryConnector({ orreryUrl: "https://orrery.acct.workers.dev", fetchImpl: fn });
    const res = await c.auditDomain("https://acme.example.com/");
    assert.equal(res.status, "completed_edge_audit");
    assert.match(res.diagnostics[0], /503/);
  });
});

describe("handler surfaces audit failures", () => {
  const baseTask = (spec: any) => ({
    id: 1,
    taskId: "t1",
    topic: "seo.audit",
    source: "unit-test",
    spec,
    status: "running" as const,
    createdAt: 0,
    updatedAt: 0,
  });

  test("an SSRF target fails the task", async () => {
    const handler = new DefaultPodHandler();
    let published = false;
    await assert.rejects(
      handler.handle(baseTask({ url: "http://169.254.169.254/latest/meta-data/" }), {
        podConfig: loadPodConfig(),
        now: 0,
        publishEvent: async () => {
          published = true;
        },
      }),
      UnsafeUrlError
    );
    assert.equal(published, false);
  });

  test("a domain smuggling credentials or a port fails the task", async () => {
    const handler = new DefaultPodHandler();
    for (const domain of ["evil@127.0.0.1", "example.com:6379"]) {
      await assert.rejects(
        handler.handle(baseTask({ domain }), { podConfig: loadPodConfig(), now: 0, publishEvent: async () => {} }),
        UnsafeUrlError,
        domain
      );
    }
  });

  test("an all-paths audit failure fails the task instead of reporting success", async () => {
    const handler = new DefaultPodHandler();
    const binding = { fetch: (async () => new Response("down", { status: 503 })) as unknown as typeof fetch };
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new TypeError("network disabled in tests");
    }) as typeof fetch;
    try {
      await assert.rejects(
        handler.handle(baseTask({ url: "https://acme.example.com/" }), {
          podConfig: loadPodConfig(),
          now: 0,
          orreryBinding: binding,
          publishEvent: async () => {},
        }),
        /Technical audit failed/
      );
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
