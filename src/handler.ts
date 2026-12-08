import { TaskRecord, HandlerContext, TaskHandler } from "./types.js";
import { OrreryConnector } from "./orrery-connector.js";

/**
 * ============================================================================
 * AUTHORITY NETWORK SEO POD HANDLER
 * ============================================================================
 * Production SEO execution engine for the Authority Network (96+ commercial
 * web properties, PBN syndication nodes, and niche authority portals).
 *
 * Core Capabilities:
 *  1. 2026 AI Search Engine & Web Crawler Governance (robots.txt generation)
 *  2. Schema.org JSON-LD Structured Data Generation
 *  3. On-Page Metadata & OpenGraph Optimization
 *  4. Orrery Pod Connector (Deep 16-check crawler & citation classifier)
 *  5. Complete Automated Site Fix Packs (e.g. Example Clinic)
 *  6. Instant IndexNow protocol submission (Bing, Yandex, Seznam)
 *  7. Live Google SERP query & competitive rank analysis (Serper API)
 */

export interface SeoRobotsConfig {
  domain: string;
  sitemapUrl?: string;
  allowAiSearch?: boolean;      // Allow Perplexity, OAI-SearchBot, Claude-Web
  allowAiTraining?: boolean;    // Allow AI training crawlers, including Bytespider; false blocks them (default: true)
  disallowPaths?: string[];     // Private paths repeated in every group (e.g. lead funnels)
}

const SEARCH_ENGINE_AGENTS = ["Googlebot", "Bingbot", "Applebot", "Slurp", "DuckDuckBot", "YandexBot", "Baiduspider"];
const AI_SEARCH_AGENTS = [
  "OAI-SearchBot", "ChatGPT-User", "PerplexityBot", "Perplexity-User",
  "Claude-SearchBot", "Claude-User", "Claude-Web", "Meta-ExternalAgent",
];
const AI_TRAINING_AGENTS = [
  "GPTBot", "CCBot", "Bytespider", "ClaudeBot", "anthropic-ai", "Google-Extended", "Applebot-Extended",
  "cohere-ai", "cohere-training-data-crawler", "Amazonbot", "Meta-ExternalFetcher", "FacebookBot",
  "Diffbot", "MistralAI-User",
];

export interface SeoSchemaConfig {
  type: "Organization" | "WebSite" | "Article" | "LocalBusiness" | "MedicalBusiness" | "FAQPage";
  domain: string;
  name: string;
  description: string;
  url: string;
  details?: Record<string, any>;
}

export interface SeoMetaConfig {
  title: string;
  targetKeyword: string;
  description: string;
  url: string;
}

export class AuthoritySeoPodHandler implements TaskHandler {
  public name = "authority-seo-handler";

  public canHandle(topic: string, _spec: any): boolean {
    return topic.startsWith("seo.") || topic === "task.assigned";
  }

  public async handle(task: TaskRecord, context: HandlerContext): Promise<any> {
    const { podConfig, now, publishEvent } = context;

    console.log(`[${podConfig.id}] Processing SEO task: ${task.taskId} (Topic: ${task.topic})`);

    const spec = task.spec || {};
    const subAction = spec.action || (task.topic.includes(".") ? task.topic.split(".")[1] : "audit");

    let seoResult: any;

    switch (subAction) {
      case "robots":
      case "crawler_policy": {
        seoResult = this.generateRobotsTxt(spec);
        break;
      }
      case "schema": {
        seoResult = this.generateSchemaJsonLd(spec);
        break;
      }
      case "sample_fixpack":
      case "fixpack":
      case "seo_fixpack": {
        seoResult = this.generateSampleFixpack();
        break;
      }
      case "indexnow":
      case "submit_indexnow": {
        seoResult = await this.submitIndexNow(spec, context);
        break;
      }
      case "serp":
      case "google_serp": {
        seoResult = await this.searchGoogleSerp(spec, context);
        break;
      }
      case "exa":
      case "exa_research": {
        seoResult = await this.searchExaResearch(spec, context);
        break;
      }
      case "meta": {
        seoResult = this.auditAndOptimizeMeta(spec);
        break;
      }
      case "humanize":
      case "content_quality": {
        seoResult = this.auditContentHumanization(spec);
        break;
      }
      case "refresh":
      case "blog_refresher": {
        seoResult = await this.blogRefresher(spec, context);
        break;
      }
      case "reddit_serp":
      case "parasite_pr": {
        seoResult = await this.redditSerpAndParasite(spec, context);
        break;
      }
      case "rag_audit":
      case "rag_chunkability": {
        seoResult = this.auditRagChunkability(spec);
        break;
      }
      case "audit":
      case "scan":
      default: {
        const targetUrl = spec.url || (spec.domain ? `https://${spec.domain}/` : undefined);
        if (targetUrl) {
          const connector = new OrreryConnector({
            orreryUrl: podConfig.orreryUrl,
            orreryAllowedHosts: podConfig.orreryAllowedHosts ?? context.env?.ORRERY_ALLOWED_HOSTS,
            FACTORY_HUB_TOKEN: podConfig.hubToken,
            ORRERY: context.orreryBinding || (podConfig as any).ORRERY || (podConfig as any).orreryBinding,
          });
          // Throws UnsafeUrlError for a rejected target, failing the task explicitly.
          const audit = await connector.auditDomain(targetUrl, { sampleCap: spec.sampleCap || 10 });
          if (audit?.status === "failed") {
            throw new Error(`${audit.error}: ${(audit.diagnostics || []).join("; ")}`);
          }
          let domain = "target.domain";
          try { domain = new URL(targetUrl).hostname; } catch {}

          const recommendedRobots = this.generateRobotsTxt({ domain });
          const recommendedSchema = this.generateSchemaJsonLd({
            type: domain.includes("Example Clinic") ? "MedicalBusiness" : "Organization",
            domain,
            name: spec.brandName || domain.split(".")[0],
            description: spec.description || `Official web property for ${domain}`,
            url: targetUrl,
          });

          seoResult = {
            audit,
            remediation: {
              recommendedRobots,
              recommendedSchema,
            },
          };
        } else {
          seoResult = this.auditAndOptimizeMeta(spec);
        }
        break;
      }
    }

    const payload = {
      status: "success",
      completedBy: podConfig.id,
      role: podConfig.role,
      lob: podConfig.lob,
      taskId: task.taskId,
      topic: task.topic,
      action: subAction,
      result: seoResult,
      timestamp: now,
      processedAt: now,
    };

    // Broadcast task completion back to the PM Pod via Tincan mesh
    await publishEvent("task.completed", "pod:pm", {
      taskId: task.taskId,
      workerPod: podConfig.id,
      event: "completed",
      result: payload,
      timestamp: now,
      summary: seoResult?.summary || "SEO remediation complete",
    });

    return payload;
  }

  /**
   * Generates a 2026 AI Search & Crawler Governance policy.
   *
   * Default posture is allow-all: search engines, AI citation engines AND AI
   * training crawlers, so the property is cited today and present in future
   * model knowledge. Training can still be opted out per property.
   *
   * A crawler obeys only the most specific group that names it, so
   * `disallowPaths` is repeated in every group rather than only under `*`.
   */
  public generateRobotsTxt(config: Partial<SeoRobotsConfig>): { robotsTxt: string; summary: string } {
    const domain = config.domain || "example.com";
    const sitemapUrl = config.sitemapUrl || `https://${domain}/sitemap.xml`;
    const allowAiSearch = config.allowAiSearch !== false; // Default: true
    const allowAiTraining = config.allowAiTraining !== false; // Default: true (opt in to future models)
    const disallowPaths = (config.disallowPaths ?? []).filter((path) => path.startsWith("/") && path !== "/");

    const group = (comment: string, agents: string[], allow: boolean): string[] => [
      comment,
      ...agents.map((agent) => `User-agent: ${agent}`),
      ...(allow ? ["Allow: /", ...disallowPaths.map((path) => `Disallow: ${path}`)] : ["Disallow: /"]),
      "",
    ];

    const lines: string[] = [
      "# ===========================================================================",
      `# 2026 AI Search Engine & Web Crawler Governance Policy`,
      `# Property: ${domain}`,
      `# Generated: ${new Date().toISOString()}`,
      "# Cloudflare Managed robots.txt / Block AI bots must stay OFF: they",
      "# prepend Disallow groups that override this policy at the edge.",
      "# ===========================================================================",
      "",
      ...group("# Standard Search Engines (Always Allowed)", SEARCH_ENGINE_AGENTS, true),
      ...group(
        allowAiSearch
          ? "# AI Citation & Search Engines (Allowed for LLM citations and AI answers)"
          : "# AI Citation & Search Engines (Disallowed)",
        AI_SEARCH_AGENTS,
        allowAiSearch,
      ),
      ...group(
        allowAiTraining
          ? "# AI Model Training Crawlers (Allowed: include this property in future models)"
          : "# AI Model Training Crawlers (Disallowed)",
        AI_TRAINING_AGENTS,
        allowAiTraining,
      ),
      "# Fallback Policy for All Other User Agents",
      "User-agent: *",
      `Content-Signal: search=yes, ai-input=${allowAiSearch ? "yes" : "no"}, ai-train=${allowAiTraining ? "yes" : "no"}`,
      "Allow: /",
      ...disallowPaths.map((path) => `Disallow: ${path}`),
      "",
      `Sitemap: ${sitemapUrl}`,
    ];

    return {
      robotsTxt: lines.join("\n"),
      summary: `Generated 2026 crawler governance for ${domain} (AI Search: ${allowAiSearch ? 'ALLOWED' : 'BLOCKED'}, Training Scrapers: ${allowAiTraining ? 'ALLOWED' : 'BLOCKED'}).`,
    };
  }

  /**
   * Generates Schema.org JSON-LD structured data for knowledge graph expansion
   */
  public generateSchemaJsonLd(config: Partial<SeoSchemaConfig>): Record<string, any> {
    const schemaType = config.type || "Organization";
    const domain = config.domain || "example.com";
    const name = config.name || "Default Entity";
    const url = config.url || `https://${domain}/`;
    const description = config.description || "Leading authority in our domain space.";

    const baseSchema: Record<string, any> = {
      "@context": "https://schema.org",
      "@type": schemaType,
      name,
      url,
      description,
    };

    if (schemaType === "Organization" || schemaType === "LocalBusiness" || schemaType === "MedicalBusiness") {
      baseSchema.logo = `${url.replace(/\/+$/, "")}/logo.png`;
      if (config.details?.phone) {
        baseSchema.telephone = config.details.phone;
      }
      if (config.details?.addressLocality && config.details?.addressCountry) {
        baseSchema.address = {
          "@type": "PostalAddress",
          addressLocality: config.details.addressLocality,
          addressRegion: config.details.addressRegion || "",
          addressCountry: config.details.addressCountry,
        };
      }
      if (schemaType === "MedicalBusiness" && config.details?.medicalSpecialty) {
        baseSchema.medicalSpecialty = config.details.medicalSpecialty;
      }
      if (config.details?.services && Array.isArray(config.details.services)) {
        baseSchema.hasOfferCatalog = {
          "@type": "OfferCatalog",
          name: `${name} Services`,
          itemListElement: config.details.services.map((svc: string, idx: number) => ({
            "@type": "Offer",
            itemOffered: {
              "@type": "Service",
              name: svc,
            },
            position: idx + 1,
          })),
        };
      }
    }

    return baseSchema;
  }

  /**
   * Evaluates on-page title, meta description, and target keyword density
   */
  public auditAndOptimizeMeta(config: Partial<SeoMetaConfig>): Record<string, any> {
    const rawTitle = config.title || "Authority Portal - Industry Insights";
    const rawDesc = config.description || "Discover verified analysis and expert guides.";
    const keyword = config.targetKeyword || "commercial finance";

    // Optimization rules: Title <= 60 chars, Desc <= 155 chars
    let optimizedTitle = rawTitle;
    if (optimizedTitle.length > 60) {
      optimizedTitle = optimizedTitle.slice(0, 57) + "...";
    }

    let optimizedDesc = rawDesc;
    if (optimizedDesc.length > 155) {
      optimizedDesc = optimizedDesc.slice(0, 152) + "...";
    }

    const keywordInTitle = optimizedTitle.toLowerCase().includes(keyword.toLowerCase());
    const keywordInDesc = optimizedDesc.toLowerCase().includes(keyword.toLowerCase());

    const titleLength = rawTitle.length;
    const descLength = rawDesc.length;

    const titleStatus =
      titleLength >= 50 && titleLength <= 60
        ? "optimal"
        : titleLength < 50
        ? "too_short"
        : "too_long";

    const descStatus =
      descLength >= 140 && descLength <= 160
        ? "optimal"
        : descLength < 140
        ? "too_short"
        : "too_long";

    return {
      url: config.url || "https://example.com/",
      score: (keywordInTitle ? 40 : 0) + (keywordInDesc ? 30 : 0) + (optimizedTitle.length <= 60 ? 15 : 0) + (optimizedDesc.length <= 155 ? 15 : 0),
      title: {
        value: optimizedTitle,
        text: rawTitle,
        length: optimizedTitle.length,
        rawLength: titleLength,
        optimalLength: optimizedTitle.length <= 60,
        status: titleStatus,
        hasKeyword: keywordInTitle,
        recommendation:
          titleStatus === "optimal"
            ? "Title length is ideal."
            : titleLength < 50
            ? "Expand title to between 50-60 characters with high-intent modifiers."
            : "Shorten title to <= 60 characters to avoid SERP ellipsis truncation.",
      },
      description: {
        value: optimizedDesc,
        text: rawDesc,
        length: optimizedDesc.length,
        rawLength: descLength,
        optimalLength: optimizedDesc.length <= 155,
        status: descStatus,
        hasKeyword: keywordInDesc,
        recommendation:
          descStatus === "optimal"
            ? "Meta description length is ideal."
            : descLength < 140
            ? "Expand meta description to 140-160 characters for higher CTR."
            : "Shorten meta description to <= 160 characters.",
      },
      openGraph: {
        "og:title": optimizedTitle,
        "og:description": optimizedDesc,
        "og:type": "website",
        "og:url": config.url || "https://example.com",
      },
    };
  }

  /**
   * Audits page copy for AI-writing tells (20-pattern unslop + burstiness + first-40-words
   * direct-answer check + optional GPTZero score gate) and thin editorial depth.
   */
  public auditContentHumanization(options: {
    text?: string;
    html?: string;
    url?: string;
    minWords?: number;
    gptZeroAiProbability?: number;
  }): {
    url: string;
    wordCount: number;
    emDashCount: number;
    emDashPer100Words: number;
    burstinessStdDev: number;
    throatClearingIntro: boolean;
    aiTells: string[];
    thinContent: boolean;
    score: number;
    passed: boolean;
    recommendations: string[];
    summary: string;
  } {
    const rawText = options.text
      ? options.text
      : (options.html || "")
          .replace(/<script[\s\S]*?<\/script>/gi, " ")
          .replace(/<style[\s\S]*?<\/style>/gi, " ")
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim();

    const words = rawText.match(/\b[\w'-]+\b/g) || [];
    const wordCount = words.length;
    const minWords = options.minWords ?? 600;
    const emDashCount = (rawText.match(/—/g) || []).length + (rawText.match(/\s--\s/g) || []).length;
    const emDashPer100Words = Number(((emDashCount / Math.max(wordCount, 1)) * 100).toFixed(2));

    const patterns: Array<[string, RegExp]> = [
      ["staged_opener", /\b(?:let['’]s\s+(?:dive\s+in|explore|break\s+this\s+down|be\s+honest)|here['’]s\s+what\s+you\s+need\s+to\s+know|without\s+further\s+ado|now\s+let['’]s\s+look\s+at)\b/gi],
      ["inflated_filler", /\b(?:more\s+important\s+than\s+ever|in\s+today['’]s\s+fast[- ]paced|at\s+its\s+core|what\s+really\s+matters|the\s+real\s+question\s+is|it['’]s\s+important\s+to\s+note|it\s+is\s+worth\s+noting|game[- ]changer|delve\s+into|navigate\s+the\s+complexities|testament\s+to|rich\s+tapestry)\b/gi],
      ["stock_ai_vocab", /\b(?:unleash|unlock(?:ing)?\s+the\s+(?:power|potential)|elevate\s+your|holistic\s+approach|seamless(?:ly)?\s+integrat|cutting[- ]edge|paramount|pivotal\s+role|embark\s+on\s+a\s+journey|foster(?:ing)?\s+a\s+sense|in\s+the\s+ever[- ]evolving)\b/gi],
      ["not_x_but_y", /\bnot\s+(?:just|only|merely)\s+[^.!?\n]{3,60}\bbut\s+(?:also\s+)?/gi],
      ["one_line_closer", /\b(?:that\s+is\s+the\s+real\s+win|read\s+that\s+again|let\s+that\s+sink\s+in|this\s+shows\s+the\s+importance\s+of)\b/gi],
      ["arguing_with_no_one", /\b(?:this\s+isn['’]t\s+(?:mainly\s+)?about|don['’]t\s+get\s+me\s+wrong|a\s+tempting\s+approach\s+would\s+be|one\s+might\s+be\s+tempted\s+to)\b/gi],
      ["formulaic_closer", /\b(?:in\s+conclusion|to\s+sum\s+up|all\s+in\s+all|ultimately,\s+the\s+choice\s+is\s+yours)\b/gi],
    ];

    const aiTells: string[] = [];
    for (const [label, regex] of patterns) {
      const matches = rawText.match(regex) || [];
      for (const m of matches) {
        aiTells.push(`${label}: ${m.trim()}`);
      }
    }
    if (emDashCount >= 4 && emDashPer100Words > 2.5) {
      aiTells.push(`em_dash_overuse: ${emDashCount} em-dashes (${emDashPer100Words}/100 words)`);
    }

    const sentences = rawText
      .split(/(?<=[.!?])\s+/)
      .map(s => (s.match(/\b[\w'-]+\b/g) || []).length)
      .filter(len => len >= 3);
    let burstinessStdDev = 0;
    if (sentences.length >= 6) {
      const mean = sentences.reduce((a, b) => a + b, 0) / sentences.length;
      burstinessStdDev = Number(
        Math.sqrt(sentences.reduce((a, b) => a + (b - mean) ** 2, 0) / sentences.length).toFixed(2)
      );
      if (wordCount >= 300 && burstinessStdDev < 3.5) {
        aiTells.push(`low_burstiness: stdDev=${burstinessStdDev} (<3.5)`);
      }
    }

    const first40 = words.slice(0, 40).join(" ");
    const throatClearingIntro = /^(?:in\s+today['’]s\s+world|when\s+it\s+comes\s+to|have\s+you\s+ever\s+wondered|whether\s+you['’]re\s+a)\b/i.test(first40);
    if (throatClearingIntro) {
      aiTells.push("throat_clearing_intro: first 40 words stall instead of giving a direct answer");
    }

    if (typeof options.gptZeroAiProbability === "number" && options.gptZeroAiProbability > 0.5) {
      aiTells.push(`gptzero_high_ai_probability: ${Math.round(options.gptZeroAiProbability * 100)}%`);
    }

    const thinContent = wordCount < minWords;
    const score = Math.max(0, 100 - aiTells.length * 15 - (thinContent ? 25 : 0));
    const passed = aiTells.length === 0 && !thinContent;

    const recommendations: string[] = [];
    if (thinContent) {
      recommendations.push(`Expand copy from ${wordCount} words to at least ${minWords} words with concrete examples, reference tables, and practical guidance.`);
    }
    if (throatClearingIntro) {
      recommendations.push("Put the direct answer in the first 40 words without throat-clearing openers.");
    }
    if (aiTells.length > 0) {
      recommendations.push("Rewrite flagged AI-writing patterns into direct human prose with varied sentence lengths and minimal em-dashes.");
    }
    if (recommendations.length === 0) {
      recommendations.push("Content passes 20-pattern unslop, burstiness, first-40-word answer, and editorial depth thresholds.");
    }

    return {
      url: options.url || "https://example.com/",
      wordCount,
      emDashCount,
      emDashPer100Words,
      burstinessStdDev,
      throatClearingIntro,
      aiTells: aiTells.slice(0, 15),
      thinContent,
      score,
      passed,
      recommendations,
      summary: passed
        ? `Humanization & depth check passed (${wordCount} words, burstiness=${burstinessStdDev}, 0 AI tells, score ${score}/100).`
        : `Humanization & depth check flagged ${aiTells.length} issue(s) and thinContent=${thinContent} (${wordCount} words, score ${score}/100).`,
    };
  }

  /**
   * Compares a slipping page against live top-10 SERP competitors (or provided SERP results)
   * to generate a concrete section-by-section blog refresh plan.
   */
  public async blogRefresher(
    options: {
      url: string;
      targetKeyword: string;
      currentHeadings?: string[];
      currentWordCount?: number;
      serpResults?: { organic?: Array<{ title?: string; link?: string; snippet?: string }>; peopleAlsoAsk?: Array<{ question?: string }> };
    },
    context?: HandlerContext
  ): Promise<any> {
    let serp = options.serpResults;
    let serpSource = "provided";
    if (!serp) {
      try {
        serp = await this.searchGoogleSerp({ query: options.targetKeyword, num: 10 }, context);
        serpSource = "live_serper";
      } catch {
        serp = { organic: [], peopleAlsoAsk: [] };
        serpSource = "unavailable_no_api_key";
      }
    }
    const existing = (options.currentHeadings || []).join(" ").toLowerCase();
    const paaQuestions = (serp?.peopleAlsoAsk || [])
      .map(q => q.question || "")
      .filter(Boolean);
    const missingQuestions = paaQuestions.filter(q => {
      const tokens = q.toLowerCase().split(/\W+/).filter(t => t.length > 4);
      return tokens.length > 0 && !tokens.some(t => existing.includes(t));
    });
    const competitorTitles = (serp?.organic || []).slice(0, 10).map(item => ({
      title: item.title || "",
      url: item.link || "",
    }));

    return {
      url: options.url,
      targetKeyword: options.targetKeyword,
      serpSource,
      currentWordCount: options.currentWordCount ?? null,
      competitorTitles,
      missingPaaQuestions: missingQuestions,
      refreshChecklist: [
        "Place a direct 40-word answer at the top of the article.",
        "Add a structured comparison or reference table if missing.",
        ...(missingQuestions.length > 0 ? [`Add FAQ/section answers for ${missingQuestions.length} uncovered People-Also-Ask questions.`] : []),
        "Run auditContentHumanization before publishing so burstiness and AI-tell gates pass.",
      ],
      summary: `Generated blog refresh plan for ${options.url} targeting "${options.targetKeyword}" (${competitorTitles.length} SERP competitors, ${missingQuestions.length} uncovered PAA questions).`,
    };
  }

  /**
   * Surfaces high-ranking Reddit threads for a topic and builds a canonicalized
   * distribution/syndication checklist (LinkedIn, Dev.to, Reddit) without spam.
   */
  public async redditSerpAndParasite(
    options: {
      topic: string;
      canonicalUrl: string;
      brandName?: string;
    },
    context?: HandlerContext
  ): Promise<any> {
    const query = `site:reddit.com ${options.topic}`;
    let redditThreads: Array<{ title: string; url: string; snippet: string }> = [];
    let serpSource = "unavailable_no_api_key";
    try {
      const serp = await this.searchGoogleSerp({ query, num: 10 }, context);
      serpSource = "live_serper";
      redditThreads = (serp?.organic || []).map((item: any) => ({
        title: item.title || "",
        url: item.link || "",
        snippet: item.snippet || "",
      }));
    } catch {
      // Fallback to actionable search queue when no SERPER_API_KEY is configured
    }

    return {
      topic: options.topic,
      canonicalUrl: options.canonicalUrl,
      redditSearchQuery: query,
      serpSource,
      redditThreads,
      syndicationPlan: {
        linkedinArticle: `Publish a condensed 450-word takeaway summary on LinkedIn with a clear link to ${options.canonicalUrl} for the full data table and citations.`,
        redditGuidance: "Answer the poster's exact question in plain first-person language first; only link the canonical guide when directly relevant and permitted by subreddit rules.",
        devToCanonical: `Set canonical_url: ${options.canonicalUrl} in frontmatter if cross-posting technical/data breakdowns.`,
      },
      summary: `Prepared Reddit SERP queue (${redditThreads.length} threads via ${serpSource}) and canonical distribution plan for "${options.topic}".`,
    };
  }

  /**
   * Audits HTML structure for RAG retrieval and AI citation readiness
   * (Perplexity Sonar, Tavily, Brave Search, Gemini Deep Research).
   */
  public auditRagChunkability(options: {
    html?: string;
    url?: string;
    hasLlmsTxt?: boolean;
  }): {
    url: string;
    h2Chunks: number;
    danglingOpeners: string[];
    oversizedChunks: string[];
    hasExtractableTable: boolean;
    hasLlmsTxt: boolean;
    score: number;
    passed: boolean;
    recommendations: string[];
    summary: string;
  } {
    const raw = options.html || "";
    const sections = [...raw.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>([\s\S]*?)(?=<h2\b|<\/main>|<\/article>|$)/gi)];
    const danglingRe = /^(?:this|these|those|it|they|as\s+mentioned\s+above|as\s+noted\s+above|in\s+that\s+case)\b/i;
    const danglingOpeners: string[] = [];
    const oversizedChunks: string[] = [];
    let h2Chunks = 0;

    for (const match of sections) {
      const heading = match[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
      const bodyText = match[2]
        .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const words = (bodyText.match(/\b[\w'-]+\b/g) || []).length;
      if (words < 15) continue;
      h2Chunks++;
      if (danglingRe.test(bodyText)) danglingOpeners.push(heading);
      if (words > 550) oversizedChunks.push(`${heading} (${words}w)`);
    }

    const hasExtractableTable = /<table\b/i.test(raw);
    const hasLlmsTxt = Boolean(options.hasLlmsTxt);
    const score = Math.max(
      0,
      100 - danglingOpeners.length * 15 - oversizedChunks.length * 10 - (hasExtractableTable ? 0 : 10) - (hasLlmsTxt ? 0 : 10)
    );
    const passed = danglingOpeners.length === 0 && oversizedChunks.length === 0 && h2Chunks >= 2;

    const recommendations: string[] = [];
    if (danglingOpeners.length > 0) {
      recommendations.push(`Rewrite opening sentences of ${danglingOpeners.join(", ")} to name the entity explicitly instead of starting with a dangling pronoun.`);
    }
    if (oversizedChunks.length > 0) {
      recommendations.push(`Split oversized H2 sections (${oversizedChunks.join(", ")}) into 150-450 word chunks for cleaner RAG retrieval.`);
    }
    if (!hasLlmsTxt) {
      recommendations.push("Publish /llms.txt with canonical URLs and one-sentence answers for RAG/Deep Research discovery.");
    }
    if (recommendations.length === 0) {
      recommendations.push("Page structure is cleanly chunked and ready for Sonar/Tavily/Brave/Gemini DR citation.");
    }

    return {
      url: options.url || "https://example.com/",
      h2Chunks,
      danglingOpeners,
      oversizedChunks,
      hasExtractableTable,
      hasLlmsTxt,
      score,
      passed,
      recommendations,
      summary: `RAG chunkability audit: ${h2Chunks} H2 chunks, ${danglingOpeners.length} dangling openers, table=${hasExtractableTable}, llms.txt=${hasLlmsTxt}, score=${score}/100.`,
    };
  }

  /**
   * Generates a complete production SEO & AI search fix pack
   */
  public generateProductionFixpack(options: { domain?: string } = {}): {
    robotsTxt: string;
    schemaOrgJsonLd: Record<string, any>;
    onPageRecommendations: Record<string, any>;
    summary: string;
  } {
    const domain = options.domain || "clinic.example.com";
    if (domain === "clinic.example.com") {
      return this.generateSampleFixpack();
    }

    const robots = this.generateRobotsTxt({
      domain,
      sitemapUrl: `https://${domain}/sitemap.xml`,
      allowAiSearch: true,
      allowAiTraining: true,
    });

    const schema = this.generateSchemaJsonLd({
      type: "Organization",
      domain,
      name: options.domain?.split(".")[0] || "Example Organization",
      url: `https://${domain}/`,
      description: `Official web property for ${domain}`,
    });

    const homeMeta = this.auditAndOptimizeMeta({
      title: `${domain} — High Performance Edge Platform`,
      description: `Explore enterprise solutions, autonomous worker pods, and edge infrastructure with ${domain}.`,
      targetKeyword: "edge infrastructure",
      url: `https://${domain}/`,
    });

    return {
      robotsTxt: robots.robotsTxt,
      schemaOrgJsonLd: schema,
      onPageRecommendations: { home: homeMeta },
      summary: `Generated production fix pack for ${domain}: AI robots.txt allowing search, AI citation and AI training crawlers, Schema.org Organization JSON-LD, and metadata recommendations.`,
    };
  }

  /**
   * Generates the complete production fix pack for Example Clinic (clinic.example.com)
   */
  public generateSampleFixpack(): {
    robotsTxt: string;
    schemaOrgJsonLd: Record<string, any>;
    onPageRecommendations: Record<string, any>;
    summary: string;
  } {
    const robots = this.generateRobotsTxt({
      domain: "clinic.example.com",
      sitemapUrl: "https://clinic.example.com/sitemap.xml",
      allowAiSearch: true,
      allowAiTraining: true,
    });

    const schema = this.generateSchemaJsonLd({
      type: "MedicalBusiness",
      domain: "clinic.example.com",
      name: "Example Clinic",
      url: "https://clinic.example.com/",
      description: "Online clinical care and personalized health concierge services.",
      details: {
        phone: "+1-555-0100",
        addressLocality: "Denver",
        addressRegion: "CO",
        addressCountry: "US",
        medicalSpecialty: "PrimaryCare",
        services: ["GLP-1 Medical Weight Management", "Telehealth Clinical Evaluation", "Care Concierge Support"],
      },
    });

    const homeMeta = this.auditAndOptimizeMeta({
      title: "Example Clinic — Online care with a personal helping hand.",
      description: "Prepare for online care with Example Clinic. Learn how a Care Concierge can help with the practical steps.",
      targetKeyword: "online care",
      url: "https://clinic.example.com/",
    });

    const glp1Meta = this.auditAndOptimizeMeta({
      title: "GLP-1 Medical Weight Management | Example Clinic Online Care",
      description: "Explore clinician-guided GLP-1 weight management programs, personalized care plans, and ongoing clinical concierge support with Example Clinic.",
      targetKeyword: "GLP-1 medical weight management",
      url: "https://clinic.example.com/glp-1",
    });

    return {
      robotsTxt: robots.robotsTxt,
      schemaOrgJsonLd: schema,
      onPageRecommendations: {
        home: homeMeta,
        glp1: glp1Meta,
      },
      summary: "Generated 2026 AI Search crawler policy, MedicalBusiness Schema.org JSON-LD, and on-page metadata fixes for Example Clinic.",
    };
  }

  /**
   * Submits URLs to the IndexNow protocol for immediate search engine crawling
   */
  public async submitIndexNow(
    options: {
      domain?: string;
      urls?: string[];
      key?: string;
    },
    context?: HandlerContext
  ): Promise<{ status: number; success: boolean; submitted: number; host: string; message: string }> {
    const domain = options.domain || "clinic.example.com";
    const key = options.key || context?.env?.INDEXNOW_KEY || (typeof process !== "undefined" ? process.env?.INDEXNOW_KEY : "") || "";
    if (!key) {
      return {
        status: 400,
        success: false,
        submitted: 0,
        host: domain,
        message: "INDEXNOW_KEY is not configured; set it as a Worker secret and host it at /<key>.txt.",
      };
    }
    const urls = options.urls && options.urls.length > 0 ? options.urls : [`https://${domain}/`, `https://${domain}/glp-1`, `https://${domain}/guides/glp-1-care-cycle`];

    const payload = {
      host: domain,
      key,
      keyLocation: `https://${domain}/${key}.txt`,
      urlList: urls,
    };

    try {
      const resp = await fetch("https://api.indexnow.org/IndexNow", {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        body: JSON.stringify(payload),
      });

      return {
        status: resp.status,
        success: resp.status === 200 || resp.status === 202,
        submitted: urls.length,
        host: domain,
        message: resp.status === 200 || resp.status === 202
          ? "URLs submitted successfully to IndexNow."
          : `IndexNow returned status ${resp.status}`,
      };
    } catch (err: any) {
      return {
        status: 500,
        success: false,
        submitted: 0,
        host: domain,
        message: `Failed to submit to IndexNow: ${err.message}`,
      };
    }
  }

  /**
   * Executes a live Google SERP query using Serper.dev API
   */
  public async searchGoogleSerp(
    options: {
      query: string;
      apiKey?: string;
      num?: number;
      country?: string;
    },
    context?: HandlerContext
  ): Promise<any> {
    const apiKey = options.apiKey || context?.env?.SERPER_API_KEY || context?.env?.SISTRIX_API_KEY || (typeof process !== "undefined" ? (process.env?.SERPER_API_KEY || process.env?.SISTRIX_API_KEY) : "");
    if (!apiKey) {
      throw new Error("SERPER_API_KEY is required to query live Google SERP");
    }

    const resp = await fetch("https://google.serper.dev/search", {
      method: "POST",
      headers: {
        "X-API-KEY": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        q: options.query,
        num: options.num || 10,
        gl: options.country || "us",
      }),
    });

    if (!resp.ok) {
      throw new Error(`Serper API returned status ${resp.status}: ${await resp.text()}`);
    }

    return await resp.json();
  }

  /**
   * Executes semantic/neural research via Exa API (https://api.exa.ai/search)
   * for competitor discovery, citation sourcing, and deep topical research.
   */
  public async searchExaResearch(
    options: {
      query: string;
      apiKey?: string;
      numResults?: number;
      includeDomains?: string[];
      excludeDomains?: string[];
    },
    context?: HandlerContext
  ): Promise<any> {
    const apiKey = options.apiKey || context?.env?.EXA_API_KEY || (typeof process !== "undefined" ? process.env?.EXA_API_KEY : "");
    if (!apiKey) {
      throw new Error("EXA_API_KEY is required for Exa research");
    }

    const body: Record<string, any> = {
      query: options.query,
      type: "auto",
      numResults: options.numResults || 10,
      contents: { highlights: { numSentences: 3 } },
    };
    if (options.includeDomains?.length) body.includeDomains = options.includeDomains;
    if (options.excludeDomains?.length) body.excludeDomains = options.excludeDomains;

    const resp = await fetch("https://api.exa.ai/search", {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (!resp.ok) {
      throw new Error(`Exa API returned status ${resp.status}: ${await resp.text()}`);
    }

    return await resp.json();
  }
}

export const activeHandler: TaskHandler = new AuthoritySeoPodHandler();
export { AuthoritySeoPodHandler as DefaultPodHandler };
