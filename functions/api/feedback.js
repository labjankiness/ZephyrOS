// Cloudflare Pages Function: POST /api/feedback
//
// Receives the landing-page feedback form and files it on GitHub server-side,
// so visitors never leave the site and the GitHub token never reaches the browser.
//
// Secrets (wrangler pages secret put ...):
//   GITHUB_TOKEN      fine-grained PAT, this repo only: Issues R/W (+ Discussions R/W if enabled)
//   TURNSTILE_SECRET  Cloudflare Turnstile secret key
// Vars (wrangler.toml):
//   GITHUB_REPO               "owner/name"
//   ALLOWED_ORIGINS           comma-separated origins allowed to submit
//   DISCUSSIONS_ENABLED       "true" to send `feedback` to Discussions instead of Issues
//   DISCUSSION_CATEGORY_SLUG  Discussions category slug for feedback (default "general")
// Optional binding:
//   RATE_KV                   KV namespace for a best-effort per-IP / per-email limit
//   FEEDBACK_KV               KV namespace; keeps submitter emails PRIVATE (never put on GitHub)

const CATEGORIES = {
  bug:         { label: "bug",         title: "Bug" },
  improvement: { label: "enhancement", title: "Improvement" },
  solution:    { label: "solution",    title: "Solution" },
  feedback:    { label: "feedback",    title: "Feedback", discussion: true },
};
const EDITIONS = ["core", "scholar", "dev", "soc", "lite", "unsure"];
const LIMITS = { title: 120, body: 4000, name: 60, minBody: 10 };
const RATE = { max: 5, windowSec: 3600 };
const EMAIL_RE = /^[A-Za-z0-9._%+-]{1,64}@([A-Za-z0-9-]+\.)+[A-Za-z]{2,24}$/;
// Common throwaway providers. Extend as needed.
const DISPOSABLE = new Set([
  "mailinator.com", "guerrillamail.com", "guerrillamail.net", "10minutemail.com", "10minutemail.net",
  "tempmail.com", "temp-mail.org", "temp-mail.io", "throwawaymail.com", "yopmail.com", "yopmail.net",
  "trashmail.com", "getnada.com", "sharklasers.com", "dispostable.com", "maildrop.cc", "fakeinbox.com",
  "mailnesia.com", "mintemail.com", "mohmal.com", "emailondeck.com", "tempail.com", "burnermail.io",
]);

const json = (obj, status = 200) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

// Strip control chars, trim, cap length.
const clean = (v, max) =>
  String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim().slice(0, max);

// Stop form text from pinging users/teams or auto-linking issues: insert a
// zero-width space after "@" and "#<digit>" so GitHub no longer parses them.
const neutralize = (s) => s.replace(/@(?=[\w-])/g, "@​").replace(/#(?=\d)/g, "#​");

async function verifyTurnstile(token, ip, env) {
  const form = new FormData();
  form.append("secret", env.TURNSTILE_SECRET);
  form.append("response", token);
  if (ip) form.append("remoteip", ip);
  const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
  return r.ok && (await r.json()).success === true;
}

// The email's domain must be able to receive mail (MX, or A as the RFC fallback).
async function domainCanReceiveMail(domain) {
  for (const type of ["MX", "A"]) {
    try {
      const r = await fetch(
        `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=${type}`,
        { headers: { accept: "application/dns-json" } }
      );
      if (!r.ok) continue;
      const d = await r.json();
      if (d.Status === 0 && Array.isArray(d.Answer) && d.Answer.some((a) => a.type === (type === "MX" ? 15 : 1))) return true;
    } catch { /* try next */ }
  }
  return false;
}

// Best-effort limiter (KV is eventually consistent). Pair with a Cloudflare
// WAF rate-limiting rule on /api/feedback for a hard limit.
async function rateLimited(id, env) {
  if (!env.RATE_KV || !id) return false;
  const key = `rl:${id}`;
  const n = parseInt((await env.RATE_KV.get(key)) || "0", 10);
  if (n >= RATE.max) return true;
  await env.RATE_KV.put(key, String(n + 1), { expirationTtl: RATE.windowSec });
  return false;
}

const gh = (env, path, init = {}) =>
  fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${env.GITHUB_TOKEN}`,
      accept: "application/vnd.github+json",
      "user-agent": "zephyros-feedback-worker",
      "x-github-api-version": "2022-11-28",
      ...(init.headers || {}),
    },
  });

async function createIssue(env, cat, title, body) {
  const r = await gh(env, `/repos/${env.GITHUB_REPO}/issues`, {
    method: "POST",
    body: JSON.stringify({ title, body, labels: [cat.label, "from-website"] }),
  });
  if (!r.ok) throw new Error(`issue ${r.status}`);
  return `issue#${(await r.json()).number}`;
}

async function createDiscussion(env, title, body) {
  const [owner, name] = env.GITHUB_REPO.split("/");
  const slug = env.DISCUSSION_CATEGORY_SLUG || "general";
  const q = await gh(env, "/graphql", {
    method: "POST",
    body: JSON.stringify({
      query: `query($o:String!,$n:String!){repository(owner:$o,name:$n){id discussionCategories(first:25){nodes{id slug}}}}`,
      variables: { o: owner, n: name },
    }),
  });
  const repo = (await q.json())?.data?.repository;
  const category = repo?.discussionCategories?.nodes?.find((c) => c.slug === slug);
  if (!repo || !category) throw new Error("discussion category not found");
  const m = await gh(env, "/graphql", {
    method: "POST",
    body: JSON.stringify({
      query: `mutation($r:ID!,$c:ID!,$t:String!,$b:String!){createDiscussion(input:{repositoryId:$r,categoryId:$c,title:$t,body:$b}){discussion{id}}}`,
      variables: { r: repo.id, c: category.id, t: title, b: body },
    }),
  });
  const res = await m.json();
  if (!m.ok || res.errors) throw new Error("discussion create failed");
  return `discussion:${res.data.createDiscussion.discussion.id}`;
}

export async function onRequestPost({ request, env }) {
  // Same-site only.
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const origin = request.headers.get("origin");
  if (!origin || (allowed.length && !allowed.includes(origin))) return json({ ok: false, error: "forbidden" }, 403);

  let data;
  try { data = await request.json(); } catch { return json({ ok: false, error: "invalid" }, 400); }

  // Honeypot: real users leave this empty. Pretend success to bots.
  if (clean(data.website, 100)) return json({ ok: true });

  const catKey = clean(data.category, 20);
  const cat = CATEGORIES[catKey];
  const title = clean(data.title, LIMITS.title);
  const body = clean(data.body, LIMITS.body);
  const name = clean(data.name, LIMITS.name);
  const email = clean(data.email, 254).toLowerCase();
  const edition = EDITIONS.includes(data.edition) ? data.edition : "unsure";
  if (!cat || !title || body.length < LIMITS.minBody) return json({ ok: false, error: "invalid" }, 400);
  if (!EMAIL_RE.test(email)) return json({ ok: false, error: "email" }, 400);
  const domain = email.split("@")[1];
  if (DISPOSABLE.has(domain)) return json({ ok: false, error: "email_disposable" }, 400);

  const ip = request.headers.get("cf-connecting-ip") || "";
  if (!env.GITHUB_TOKEN || !env.TURNSTILE_SECRET || !env.GITHUB_REPO) return json({ ok: false, error: "server" }, 500);
  if (!(await verifyTurnstile(clean(data.turnstile, 2048), ip, env))) return json({ ok: false, error: "captcha" }, 400);
  if ((await rateLimited(ip, env)) || (await rateLimited(email, env))) return json({ ok: false, error: "rate" }, 429);
  if (!(await domainCanReceiveMail(domain))) return json({ ok: false, error: "email" }, 400);

  // The email is NEVER written to GitHub (issues are public); it is kept privately in FEEDBACK_KV.
  const text =
    `${neutralize(body)}\n\n---\n` +
    `**Edition:** ${edition}  \n**Category:** ${cat.title}  \n` +
    `**Submitted by:** ${name ? neutralize(name) : "anonymous"} via zephyros website`;
  const heading = `[${cat.title}] ${neutralize(title)}`;

  try {
    const ref = cat.discussion && env.DISCUSSIONS_ENABLED === "true"
      ? await createDiscussion(env, heading, text)
      : await createIssue(env, cat, heading, text);
    if (env.FEEDBACK_KV) {
      const id = `fb:${new Date().toISOString()}:${crypto.randomUUID().slice(0, 8)}`;
      await env.FEEDBACK_KV.put(id, JSON.stringify({ email, ref, category: catKey, title, name }), { expirationTtl: 60 * 60 * 24 * 365 });
    }
  } catch (e) {
    console.error("github error", e.message);
    return json({ ok: false, error: "upstream" }, 502);
  }
  return json({ ok: true });
}

// Anything but POST.
export const onRequest = () => json({ ok: false, error: "method" }, 405);
