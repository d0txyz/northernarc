/*
  Northern Arc Grant Finder: AI company scan (Vercel serverless function, Node 20+).
  POST /api/scan  { website: "example.ca", turnstile: "<token>" }
  Reads the company's public homepage, then asks Claude Haiku which programs in the
  Northern Arc library the company is likely eligible for.

  Environment variables (set in Vercel > Project > Settings > Environment Variables):
    ANTHROPIC_API_KEY       required, never sent to the browser
    KV_REST_API_URL / KV_REST_API_TOKEN (or UPSTASH_REDIS_REST_URL / _TOKEN)
                            durable counters; added automatically by the Upstash for Redis
                            integration in the Vercel Marketplace (free tier is plenty)
    TURNSTILE_SECRET_KEY    Cloudflare Turnstile bot check (free); pair with turnstileSiteKey on the page
    ALLOWED_ORIGINS         optional, comma list; default northernarc.ca plus this project's vercel.app links
    SCAN_LIMIT_PER_IP       optional, AI scans per IP per day (default 5)
    SCAN_DAILY_CAP          optional, AI scans for the whole site per day (default 300, about $1.20 at most)
    SCAN_DISABLED           optional, set to 1 to switch the scan off instantly

  Abuse and cost protection, in order: origin check, honeypot, bot check, per-IP burst limit (2 a
  minute), per-IP daily limit, site-wide daily cap, 7-day cache per website, capped page text and
  answer length. Counters live in Redis so they hold across serverless instances; without Redis
  they fall back to memory (weaker, per instance).
*/
import Anthropic from "@anthropic-ai/sdk";
import dns from "node:dns/promises";
import net from "node:net";
import { readFileSync } from "node:fs";

const MODEL = "claude-haiku-5-5";
const CATALOG = JSON.parse(readFileSync(new URL("./_catalog.json", import.meta.url), "utf8"));
const CATALOG_IDS = new Set(CATALOG.map((p) => p.id));
const LIMIT = parseInt(process.env.SCAN_LIMIT_PER_IP || "5", 10);
const DAILY_CAP = parseInt(process.env.SCAN_DAILY_CAP || "300", 10);
const BURST = 2; /* scans per IP per minute */
const CACHE_DAYS = 7;
const MAX_TEXT = 10000; /* characters of website text sent to the model */
const REDIS_URL = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || "";
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || "";
const mem = new Map(); /* fallback only: per warm instance */

const client = new Anthropic({ maxRetries: 1, timeout: 25000 }); /* reads ANTHROPIC_API_KEY */
class UserError extends Error {}

const SYSTEM = [
  "You screen Canadian organizations for government funding eligibility for Northern Arc Public Affairs, a federal government relations firm.",
  "You receive text from an organization's public website and a catalog of federal and provincial programs.",
  "Infer the organization's profile, then pick up to 8 catalog programs it most plausibly qualifies for, best first.",
  "Rules: only use program ids from the catalog. Respect each program's regions, applicant types, size limits and project floors.",
  "If the website does not show something (province, headcount), use 'unknown' rather than guessing. Never invent facts about the company.",
  "Write reasons in plain, confident business English, under 30 words, specific to this company. Never use em dashes.",
  "This is a preliminary screen, not advice. Keep the tone helpful and factual.",
  "",
  "PROGRAM CATALOG (JSON):",
  JSON.stringify(CATALOG)
].join("\n");

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["company", "programs", "headline"],
  properties: {
    headline: { type: "string", description: "One sentence on this company's best funding angle." },
    company: {
      type: "object",
      additionalProperties: false,
      required: ["name", "summary", "province", "orgType", "sector", "sizeBand", "purposes"],
      properties: {
        name: { type: "string" },
        summary: { type: "string", description: "What the company does, max 35 words." },
        province: { type: "string", enum: ["AB", "BC", "SK", "MB", "ON", "QC", "NS", "NB", "PE", "NL", "YT", "NT", "NU", "unknown"] },
        orgType: { type: "string", enum: ["business", "nfp", "indigenous"] },
        sector: { type: "string", enum: ["tech", "defence", "cleantech", "mfg", "agri", "minerals", "life", "construction", "other"] },
        sizeBand: { type: "string", enum: ["5", "30", "150", "400", "1000", "unknown"] },
        purposes: {
          type: "array",
          items: { type: "string", enum: ["rd", "commercial", "capital", "adoption", "emissions", "export", "hiring", "procurement"] }
        }
      }
    },
    programs: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "fit", "reason"],
        properties: {
          id: { type: "string" },
          fit: { type: "string", enum: ["strong", "good", "possible"] },
          reason: { type: "string" }
        }
      }
    }
  }
};

function isPrivateIp(ip) {
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v.startsWith("::ffff:")) return isPrivateIp(v.slice(7));
    return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80");
  }
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

async function safeUrl(input) {
  let s = String(input || "").trim();
  if (!s || s.length > 300) throw new UserError("Please enter your company website.");
  if (!/^https?:\/\//i.test(s)) s = "https://" + s;
  const u = new URL(s);
  if (!["http:", "https:"].includes(u.protocol) || u.username || u.password) throw new UserError("That website address is not valid.");
  if (u.port && !["80", "443"].includes(u.port)) throw new UserError("That website address is not valid.");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) throw new UserError("Please enter your website's domain name, for example yourcompany.ca.");
  if (!host.includes(".") || /localhost$/i.test(host)) throw new UserError("That website address is not valid.");
  const addrs = await dns.lookup(u.hostname, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new UserError("That website address is not valid.");
  return u;
}

function htmlToText(html) {
  const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "";
  const desc = (html.match(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)/i) || [])[1] || "";
  const body = html
    .replace(/<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h\d|section|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&rsquo;/g, "'").replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
  return ("TITLE: " + title + "\nDESCRIPTION: " + desc + "\n\n" + body).slice(0, MAX_TEXT);
}

async function fetchPage(u) {
  /* Follow up to 3 redirects manually so every hop is re-checked against private addresses. */
  let url = u;
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
      headers: { "User-Agent": "Mozilla/5.0 (compatible; NorthernArcGrantFinder/1.0)", "Accept": "text/html" }
    });
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
      url = await safeUrl(new URL(r.headers.get("location"), url).toString());
      continue;
    }
    if (!r.ok) throw new UserError("We could not read that website (status " + r.status + ").");
    const reader = r.body.getReader();
    let size = 0; const chunks = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length; chunks.push(value);
      if (size > 600000) { reader.cancel(); break; }
    }
    return Buffer.concat(chunks).toString("utf8");
  }
  throw new UserError("That website redirects too many times.");
}

/* ---------- counters and cache (Upstash Redis REST, no extra package) ---------- */
async function redis(cmds) {
  const r = await fetch(REDIS_URL.replace(/\/$/, "") + "/pipeline", {
    method: "POST",
    headers: { Authorization: "Bearer " + REDIS_TOKEN, "Content-Type": "application/json" },
    body: JSON.stringify(cmds),
    signal: AbortSignal.timeout(3000)
  });
  if (!r.ok) throw new Error("redis " + r.status);
  return (await r.json()).map((x) => x.result);
}
async function incr(key, ttl) {
  if (REDIS_URL && REDIS_TOKEN) {
    try { return (await redis([["INCR", key], ["EXPIRE", key, String(ttl), "NX"]]))[0]; } catch (e) { console.error("scan: redis down", e.message); }
  }
  const now = Date.now(), m = mem.get(key);
  const v = m && m.exp > now ? m.v + 1 : 1;
  mem.set(key, { v, exp: m && m.exp > now ? m.exp : now + ttl * 1000 });
  return v;
}
async function cacheGet(key) {
  if (!REDIS_URL || !REDIS_TOKEN) return null;
  try { const v = (await redis([["GET", key]]))[0]; return v ? JSON.parse(v) : null; } catch (e) { return null; }
}
async function cacheSet(key, val) {
  if (!REDIS_URL || !REDIS_TOKEN) return;
  try { await redis([["SET", key, JSON.stringify(val), "EX", String(CACHE_DAYS * 86400)]]); } catch (e) {}
}

function originOk(req) {
  const o = String(req.headers.origin || req.headers.referer || "");
  if (!o) return false;
  let host;
  try { host = new URL(o).hostname; } catch (e) { return false; }
  const allowed = (process.env.ALLOWED_ORIGINS || "northernarc.ca,www.northernarc.ca").split(",").map((x) => x.trim()).filter(Boolean);
  if (allowed.includes(host)) return true;
  /* This project's own preview and production links on vercel.app */
  return /^napa-website[a-z0-9-]*\.vercel\.app$/.test(host);
}

async function humanOk(token, ip) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) return true; /* bot check not set up yet */
  if (!token || String(token).length > 2048) return false;
  try {
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: new URLSearchParams({ secret, response: String(token), remoteip: ip }),
      signal: AbortSignal.timeout(5000)
    });
    return !!(await r.json()).success;
  } catch (e) { return false; }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "Use POST." });
  if (process.env.SCAN_DISABLED === "1" || !process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: "The website scan is paused right now. You can answer the questions instead." });
  if (!originOk(req)) return res.status(403).json({ error: "Not allowed." });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};
  if (body.company_fax) return res.status(400).json({ error: "Not allowed." }); /* honeypot field bots fill in */

  const ip = String(req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  if (!(await humanOk(body.turnstile, ip))) return res.status(403).json({ error: "bot", message: "Please complete the quick check and try again." });

  const day = new Date().toISOString().slice(0, 10);
  const minute = Math.floor(Date.now() / 60000);
  if ((await incr("scan:burst:" + ip + ":" + minute, 90)) > BURST) return res.status(429).json({ error: "slow", message: "Please wait a minute before scanning again." });
  if ((await incr("scan:ip:" + ip + ":" + day, 90000)) > LIMIT) return res.status(429).json({ error: "limit", message: "You have used today's free scans." });

  let url;
  try { url = await safeUrl(body.website); } catch (e) {
    return res.status(400).json({ error: e instanceof UserError ? e.message : "We could not read that website. Check the address, or answer the questions instead." });
  }

  /* The same website scanned again within a week is served from cache at no cost. */
  const cacheKey = "scan:site:" + url.hostname.replace(/^www\./, "").toLowerCase();
  const cached = await cacheGet(cacheKey);
  if (cached) return res.status(200).json(Object.assign(cached, { cached: true }));

  if ((await incr("scan:all:" + day, 90000)) > DAILY_CAP) {
    console.error("scan: daily cap reached");
    return res.status(429).json({ error: "daily", message: "The website scan is busy right now. Please answer the questions instead, or request a Briefing." });
  }

  let text;
  try { text = htmlToText(await fetchPage(url)); } catch (e) {
    return res.status(400).json({ error: e instanceof UserError ? e.message : "We could not read that website. Check the address, or answer the questions instead." });
  }
  if (text.length < 200) return res.status(422).json({ error: "That website has too little text for us to scan. Try the questions instead." });
  const hints = "";

  try {
    const response = await client.messages.create({
      model: MODEL,
      max_tokens: 4096,
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
      /* Cache the instructions and catalog (about 42k tokens) so every visitor's scan reuses them. */
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: "Website: " + url.hostname + hints + "\n\nWEBSITE TEXT:\n" + text }]
    });
    console.log("scan:", url.hostname, response.stop_reason, JSON.stringify(response.usage));
    if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") return res.status(422).json({ error: "We could not scan that website. Try the questions instead." });
    const block = response.content.find((b) => b.type === "text");
    const data = JSON.parse(block.text);
    data.programs = (data.programs || []).filter((p) => CATALOG_IDS.has(p.id)).slice(0, 8);
    data.website = url.hostname;
    await cacheSet(cacheKey, data);
    return res.status(200).json(data);
  } catch (e) {
    console.error("scan: error", e && (e.status || ""), e && e.message);
    if (e instanceof Anthropic.RateLimitError) return res.status(503).json({ error: "The scan is busy. Please try again in a minute." });
    if (e instanceof Anthropic.APIError) return res.status(502).json({ error: "The scan is unavailable right now." });
    return res.status(500).json({ error: "Something went wrong with the scan." });
  }
}
