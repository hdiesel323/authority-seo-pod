/**
 * OrreryConnector: sends a technical SEO audit to Orrery (service binding or HTTP),
 * falling back to a live edge audit. When both fail it returns an explicit
 * `status: "failed"` result with diagnostics; it never fabricates a clean pass.
 *
 * Security:
 *  - Every task-controlled audit target, every origin-derived probe
 *    (/robots.txt, /sitemap.xml, /llms.txt) and every redirect hop is checked
 *    by `assertSafeTargetUrl` (SSRF guard). Redirects are never auto-followed.
 *  - The FACTORY_HUB_TOKEN bearer is only sent through the ORRERY service binding
 *    or to an ORRERY_URL that passes `isTrustedOrreryUrl`.
 *
 * Residual risk: hostnames are checked lexically; a public DNS name that resolves
 * to a private address cannot be detected here (Workers have no DNS API).
 */

/** Thrown when a URL fails SSRF validation. Never swallowed into a fallback. */
export class UnsafeUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

const BLOCKED_HOST_SUFFIXES = [".localhost", ".local", ".internal", ".lan", ".home.arpa", ".localdomain"];
const BLOCKED_HOSTS = new Set(["localhost", "localhost.localdomain", "metadata", "metadata.google.internal"]);
const MAX_REDIRECT_HOPS = 3;
const FETCH_TIMEOUT_MS = 15_000;
const USER_AGENT = "AuthoritySeoPod-OrreryEdge/2.0";

function parseIpv4(host: string): number[] | null {
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n >= 0 && n <= 255) ? parts : null;
}

function isBlockedIpv4([a, b, c]: number[]): boolean {
  return (
    a === 0 || // 0.0.0.0/8 ("this" network, includes 0.0.0.0)
    a === 10 || // RFC1918
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // CGNAT 100.64/10
    (a === 169 && b === 254) || // link-local, incl. 169.254.169.254 metadata
    (a === 172 && b >= 16 && b <= 31) || // RFC1918
    (a === 192 && b === 168) || // RFC1918
    (a === 192 && b === 0 && (c === 0 || c === 2)) || // IETF protocol / TEST-NET-1
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) || // TEST-NET-2
    (a === 203 && b === 0 && c === 113) || // TEST-NET-3
    a >= 224 // multicast, reserved, broadcast
  );
}

/** Expands an IPv6 literal (no brackets) to 8 hextets, or null if malformed. */
function parseIpv6(host: string): number[] | null {
  if (!host.includes(":")) return null;
  let h = host.split("%")[0];
  // Embedded dotted IPv4 tail (URL usually normalises this away, but be safe).
  const v4 = h.match(/^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4) {
    const p = parseIpv4(v4[2]);
    if (!p) return null;
    h = `${v4[1]}${((p[0] << 8) | p[1]).toString(16)}:${((p[2] << 8) | p[3]).toString(16)}`;
  }
  const halves = h.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - left.length - right.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const all = [...left, ...Array(halves.length === 2 ? missing : 0).fill("0"), ...right];
  const nums = all.map((x) => (/^[0-9a-f]{1,4}$/i.test(x) ? parseInt(x, 16) : NaN));
  return nums.some(Number.isNaN) ? null : nums;
}

function isBlockedIpv6(w: number[]): boolean {
  const allZeroUntil = (n: number) => w.slice(0, n).every((x) => x === 0);
  if (allZeroUntil(8)) return true; // :: unspecified
  if (allZeroUntil(7) && w[7] === 1) return true; // ::1 loopback
  if ((w[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((w[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((w[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local
  if ((w[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (allZeroUntil(5) && (w[5] === 0xffff || w[5] === 0)) {
    // IPv4-mapped (::ffff:a.b.c.d) or IPv4-compatible (::a.b.c.d): judge the embedded v4.
    return isBlockedIpv4([w[6] >> 8, w[6] & 0xff, w[7] >> 8, w[7] & 0xff]) || w[5] === 0;
  }
  if (w[0] === 0x64 && w[1] === 0xff9b) return true; // NAT64 64:ff9b::/96
  if (w[0] === 0x2001 && w[1] === 0x0db8) return true; // documentation
  return false;
}

function normaliseHostname(url: URL): string {
  return url.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
}

/**
 * SSRF guard for any URL the edge audit will fetch. Returns the parsed URL or
 * throws UnsafeUrlError.
 */
export function assertSafeTargetUrl(raw: string | URL): URL {
  let url: URL;
  try {
    url = raw instanceof URL ? new URL(raw.href) : new URL(String(raw));
  } catch {
    throw new UnsafeUrlError(`Invalid audit target URL: ${String(raw)}`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new UnsafeUrlError(`Audit target must use http(s), got ${url.protocol}`);
  }
  if (url.username || url.password) {
    throw new UnsafeUrlError("Audit target must not contain credentials");
  }
  if (url.port !== "") {
    throw new UnsafeUrlError(`Audit target must use the default port, got ${url.port}`);
  }
  const host = normaliseHostname(url);
  if (!host) throw new UnsafeUrlError("Audit target has no hostname");
  const v4 = parseIpv4(host);
  if (v4) {
    if (isBlockedIpv4(v4)) throw new UnsafeUrlError(`Audit target ${host} is a private or reserved address`);
    return url;
  }
  if (host.includes(":")) {
    const v6 = parseIpv6(host);
    if (!v6 || isBlockedIpv6(v6)) throw new UnsafeUrlError(`Audit target ${host} is a private or reserved address`);
    return url;
  }
  if (BLOCKED_HOSTS.has(host) || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) {
    throw new UnsafeUrlError(`Audit target ${host} is an internal hostname`);
  }
  if (!host.includes(".")) {
    throw new UnsafeUrlError(`Audit target ${host} is a single-label (intranet) hostname`);
  }
  return url;
}

/** Parses ORRERY_ALLOWED_HOSTS (comma/space separated; "*.example.com" allowed). */
export function parseAllowedHosts(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((h) => String(h).trim().toLowerCase()).filter(Boolean);
  if (typeof raw !== "string") return [];
  return raw.split(/[\s,]+/).map((h) => h.trim().toLowerCase()).filter(Boolean);
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/**
 * Decides whether ORRERY_URL may receive the FACTORY_HUB_TOKEN bearer.
 * Trusted: https on *.workers.dev or an ORRERY_ALLOWED_HOSTS entry, or plain
 * http on loopback (local dev). No credentials in the URL; default port only,
 * except loopback.
 */
export function isTrustedOrreryUrl(raw: string | undefined, allowedHosts: string[] = []): boolean {
  if (!raw) return false;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  const host = normaliseHostname(url);
  if (url.protocol === "http:") return LOOPBACK_HOSTS.has(host);
  if (url.protocol !== "https:") return false;
  if (LOOPBACK_HOSTS.has(host)) return true;
  if (url.port !== "") return false;
  if (host.endsWith(".workers.dev") && host.length > ".workers.dev".length) return true;
  return allowedHosts.some((entry) =>
    entry.startsWith("*.") ? host.endsWith(entry.slice(1)) && host.length > entry.length - 1 : host === entry
  );
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export class OrreryConnector {
  baseUrl: string;
  token?: string;
  serviceBinding?: { fetch: typeof fetch };
  allowedHosts: string[];
  fetchImpl: FetchLike;
  constructor(env2: any) {
    this.baseUrl = String(env2.orreryUrl || env2.ORRERY_URL || "http://127.0.0.1:8787").replace(/\/+$/, "");
    this.token = env2.FACTORY_HUB_TOKEN || undefined;
    this.serviceBinding = env2.ORRERY;
    this.allowedHosts = parseAllowedHosts(env2.orreryAllowedHosts ?? env2.ORRERY_ALLOWED_HOSTS);
    this.fetchImpl = env2.fetchImpl || ((input: string, init?: RequestInit) => fetch(input, init));
  }

  /**
   * Audits `url`: Orrery first, then a live edge audit. Throws UnsafeUrlError for
   * a rejected target; returns `status: "failed"` with diagnostics if every
   * audit path fails.
   */
  async auditDomain(url: string, options: { sampleCap?: number; requestBudget?: number } = {}): Promise<any> {
    const target = assertSafeTargetUrl(url).href;
    const diagnostics: string[] = [];
    try {
      return await this.orreryAudit(target, options);
    } catch (err: any) {
      if (err instanceof UnsafeUrlError) throw err;
      diagnostics.push(`orrery: ${String(err?.message || err)}`);
    }
    try {
      const edge = await this.liveEdgeAudit(target);
      return { ...edge, diagnostics };
    } catch (err: any) {
      if (err instanceof UnsafeUrlError) throw err;
      diagnostics.push(`edge: ${String(err?.message || err)}`);
    }
    console.warn(`[OrreryConnector] All audit paths failed for ${target}: ${diagnostics.join("; ")}`);
    return this.failedAudit(target, diagnostics);
  }

  /** Sends the audit to Orrery via the service binding or a trusted ORRERY_URL. */
  async orreryAudit(url: string, options: { sampleCap?: number; requestBudget?: number } = {}): Promise<any> {
    const payload = {
      url,
      sample_cap: options.sampleCap ?? 10,
      request_budget: options.requestBudget ?? 25
    };
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Orrery-Connector": "1"
    };
    let resp: Response;
    if (this.serviceBinding) {
      // Service bindings route to the bound Worker regardless of hostname.
      let endpoint = "https://orrery.service/api/audit";
      try {
        endpoint = new URL("/api/audit", this.baseUrl + "/").href;
      } catch {}
      if (this.token) headers["Authorization"] = `Bearer ${this.token}`;
      resp = await this.serviceBinding.fetch(endpoint, { method: "POST", headers, body: JSON.stringify(payload), redirect: "manual" });
    } else {
      if (!isTrustedOrreryUrl(this.baseUrl, this.allowedHosts)) {
        throw new Error(
          `ORRERY_URL ${this.baseUrl} is not a trusted Orrery host (https *.workers.dev, ORRERY_ALLOWED_HOSTS, or http loopback); refusing to send credentials`
        );
      }
      if (this.token) headers["Authorization"] = `Bearer ${this.token}`;
      resp = await this.fetchImpl(`${this.baseUrl}/api/audit`, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        redirect: "manual",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
      });
    }
    if (resp.status >= 300 && resp.status < 400) {
      throw new Error(`Orrery audit request returned redirect ${resp.status}; redirects are not followed`);
    }
    if (!resp.ok) {
      const text = await resp.text().catch(() => "");
      throw new Error(`Orrery audit request failed with status ${resp.status}: ${text.slice(0, 500)}`);
    }
    const data: any = await resp.json();
    if (data?.status === "failed" || data?.error) {
      throw new Error(`Orrery reported audit failure: ${String(data.error || data.status)}`);
    }
    return {
      url: data.url || url,
      status: data.status || "completed",
      pagesCrawled: data.pages_crawled ?? data.pages?.length ?? 0,
      pages: data.pages || [],
      findings: data.findings || [],
      summary: {
        totalPages: data.summary?.total_pages ?? data.pages?.length ?? 0,
        totalFindings: data.summary?.total_findings ?? data.findings?.length ?? 0,
        schemaTypesFound: data.summary?.schema_types_found || [],
        hasSchema: data.summary?.has_schema ?? data.summary?.schema_types_found?.length > 0,
        hasRobotsTxt: data.summary?.has_robots_txt ?? false
      }
    };
  }

  /**
   * Fetches `url` without auto-following redirects. Each hop (including the
   * first) is SSRF-validated; at most MAX_REDIRECT_HOPS redirects are followed.
   */
  async safeFetch(url: string, init: RequestInit = {}): Promise<{ response: Response; finalUrl: string }> {
    let current = assertSafeTargetUrl(url);
    for (let hop = 0; ; hop++) {
      const response = await this.fetchImpl(current.href, {
        ...init,
        redirect: "manual",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
      });
      if (response.status < 300 || response.status >= 400) return { response, finalUrl: current.href };
      const location = response.headers.get("location");
      if (!location) return { response, finalUrl: current.href };
      if (hop >= MAX_REDIRECT_HOPS) {
        throw new Error(`Too many redirects (> ${MAX_REDIRECT_HOPS}) starting from ${url}`);
      }
      let next: URL;
      try {
        next = new URL(location, current);
      } catch {
        throw new UnsafeUrlError(`Invalid redirect Location from ${current.href}: ${location}`);
      }
      current = assertSafeTargetUrl(next);
    }
  }

  /**
   * Executes a live edge technical SEO/AEO crawl directly from the Cloudflare Worker
   * when the Orrery container is gated behind Cloudflare Access or asleep.
   */
  async liveEdgeAudit(url: string): Promise<any> {
    const parsed = assertSafeTargetUrl(url);
    const origin = parsed.origin;
    const init = { headers: { "User-Agent": USER_AGENT } };
    const probeErrors: string[] = [];
    const probe = (path: string) =>
      this.safeFetch(`${origin}${path}`, init)
        .then((r) => r.response)
        .catch((err: any) => {
          probeErrors.push(`${path}: ${String(err?.message || err)}`);
          return null;
        });
    const [home, robotsResp, sitemapResp, llmsResp] = await Promise.all([
      this.safeFetch(parsed.href, init),
      probe("/robots.txt"),
      probe("/sitemap.xml"),
      probe("/llms.txt")
    ]);
    const homeResp = home.response;
    if (homeResp.status >= 300 && homeResp.status < 400) {
      throw new Error(`Edge audit target ${parsed.href} redirected without a Location header (status ${homeResp.status})`);
    }
    if (homeResp.status >= 500) {
      throw new Error(`Edge audit target ${home.finalUrl} returned HTTP ${homeResp.status}`);
    }
    const html = await homeResp.text();
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const descMatch = html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i) || html.match(/<meta[^>]*content=["']([^"']*)["'][^>]*name=["']description["']/i);
    const canonMatch = html.match(/<link[^>]*rel=["']canonical["'][^>]*href=["']([^"']*)["']/i) || html.match(/<link[^>]*href=["']([^"']*)["'][^>]*rel=["']canonical["']/i);
    const h1Matches = [...html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)].map(
      (m) => m[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()
    );
    const imgTags = [...html.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0]);
    const missingAlt = imgTags.filter((tag) => !/\balt=["'][^"']+["']/i.test(tag)).length;
    const schemaTypes = new Set<string>();
    for (const m of html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
      try {
        const parsedJson = JSON.parse(m[1]);
        const collectTypes = (node: any): void => {
          if (!node || typeof node !== "object") return;
          if (Array.isArray(node)) {
            node.forEach(collectTypes);
            return;
          }
          if (node["@type"]) {
            const t = node["@type"];
            if (Array.isArray(t)) t.forEach((x) => schemaTypes.add(String(x)));
            else schemaTypes.add(String(t));
          }
          if (node["@graph"]) collectTypes(node["@graph"]);
        };
        collectTypes(parsedJson);
      } catch {
      }
    }
    const plainWords = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").trim().split(/\s+/).filter(Boolean).length;
    const hasRobotsTxt = Boolean(robotsResp && robotsResp.ok);
    const hasSitemap = Boolean(sitemapResp && sitemapResp.ok);
    const hasLlmsTxt = Boolean(llmsResp && llmsResp.ok);
    const findings: any[] = [];
    if (!homeResp.ok) {
      findings.push({ severity: "critical", issue_type: "http_error", title: `Page returned HTTP ${homeResp.status}`, summary: `${home.finalUrl} did not return HTTP 200.` });
    }
    if (!titleMatch?.[1]?.trim()) {
      findings.push({ severity: "critical", issue_type: "missing_title", title: "Missing <title> tag", summary: "Page is missing a <title> element." });
    }
    if (!descMatch?.[1]?.trim()) {
      findings.push({ severity: "high", issue_type: "missing_meta_description", title: "Missing meta description", summary: "Page is missing a meta description." });
    }
    if (!canonMatch?.[1]?.trim()) {
      findings.push({ severity: "warning", issue_type: "missing_canonical", title: "Missing canonical link", summary: "Page does not declare a canonical URL." });
    }
    if (h1Matches.length === 0) {
      findings.push({ severity: "high", issue_type: "missing_h1", title: "Missing H1 heading", summary: "No H1 heading found on page." });
    }
    if (schemaTypes.size === 0) {
      findings.push({ severity: "high", issue_type: "missing_schema", title: "No JSON-LD structured data", summary: "No Schema.org JSON-LD blocks detected." });
    }
    if (!hasRobotsTxt) {
      findings.push({ severity: "warning", issue_type: "missing_robots_txt", title: "Missing robots.txt", summary: `${origin}/robots.txt did not return HTTP 200.` });
    }
    if (!hasSitemap) {
      findings.push({ severity: "high", issue_type: "missing_sitemap", title: "Missing sitemap.xml", summary: `${origin}/sitemap.xml did not return HTTP 200.` });
    }
    if (!hasLlmsTxt) {
      findings.push({ severity: "low", issue_type: "missing_llms_txt", title: "Missing llms.txt", summary: `${origin}/llms.txt not found for AI crawler discovery.` });
    }
    const pageRecord = {
      url,
      final_url: home.finalUrl,
      status_code: homeResp.status,
      title: titleMatch?.[1]?.trim() || "",
      meta_description: descMatch?.[1]?.trim() || "",
      canonical: canonMatch?.[1]?.trim() || "",
      schema_types: [...schemaTypes],
      h1: h1Matches,
      images_missing_alt_count: missingAlt,
      word_count: plainWords
    };
    return {
      url,
      status: "completed_edge_audit",
      pagesCrawled: 1,
      pages: [pageRecord],
      findings,
      summary: {
        totalPages: 1,
        totalFindings: findings.length,
        schemaTypesFound: [...schemaTypes],
        hasSchema: schemaTypes.size > 0,
        hasRobotsTxt
      },
      probeErrors
    };
  }
  /**
   * Explicit failure result when neither Orrery nor the edge audit could run.
   * Reports no pages and no positive signals: callers must treat it as a failure.
   */
  failedAudit(url: string, diagnostics: string[]): any {
    return {
      url,
      status: "failed",
      error: `Technical audit failed for ${url}`,
      diagnostics,
      pagesCrawled: 0,
      pages: [],
      findings: [
        {
          severity: "critical",
          issue_type: "audit_failed",
          title: "Technical audit could not be performed",
          summary: diagnostics.join("; ") || "Orrery and the edge audit were both unavailable."
        }
      ],
      summary: {
        totalPages: 0,
        totalFindings: 1,
        schemaTypesFound: [],
        hasSchema: false,
        hasRobotsTxt: false
      }
    };
  }
}
