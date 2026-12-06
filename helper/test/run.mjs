// Runs the helper locally (real Cloudflare runtime, pretend AI server) and checks it.
// Usage: npm test
import { spawn } from "node:child_process";
import fs from "node:fs";

const W = "http://127.0.0.1:8799";
const ORIGIN = "https://work-wise-mom.github.io";
const ADMIN = "test-admin-password-123456";
let failures = 0;
const check = (name, cond, extra = "") => {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : "  " + extra}`);
  if (!cond) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync("/tmp/mw-kv", { recursive: true, force: true });
fs.rmSync("/tmp/mock-log.json", { force: true });
const mock = spawn("node", ["test/mock-anthropic.mjs"], { stdio: "inherit", env: { ...process.env, MOCK_PORT: "8788" } });
const dev = spawn("npx", ["wrangler", "dev", "--port", "8799", "--ip", "127.0.0.1", "--persist-to", "/tmp/mw-kv",
  "--var", "ANTHROPIC_API_KEY:test-not-a-real-key", "--var", `ADMIN_TOKEN:${ADMIN}`,
  "--var", "ANTHROPIC_BASE_URL:http://127.0.0.1:8788", "--var", "MONTHLY_QUESTION_LIMIT:8"],
  { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" } });
let devOut = "";
dev.stdout.on("data", (d) => (devOut += d));
dev.stderr.on("data", (d) => (devOut += d));

const post = async (path, body, headers = {}) => {
  const r = await fetch(W + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: ORIGIN, ...headers }, body: JSON.stringify(body) });
  let data = null; try { data = await r.json(); } catch {}
  return { status: r.status, data, headers: r.headers };
};
const admin = (path, body, token = ADMIN) => post("/admin/api/" + path, body, { Authorization: "Bearer " + token, Origin: W });
const ask = (code, questions) => post("/ask", { code, questions });

try {
  for (let i = 0; i < 60; i++) { try { const r = await fetch(W + "/"); if (r.ok) break; } catch {} await sleep(1000); }
  const home = await fetch(W + "/");
  check("helper starts", home.ok, devOut.slice(-2000));

  const page = await fetch(W + "/admin");
  check("admin page loads with locked-down headers", page.ok && (page.headers.get("content-security-policy") || "").includes("connect-src 'self'"));

  check("wrong admin password refused", (await admin("list", {}, "nope-nope-nope-nope")).status === 401);
  const made = await admin("create", { label: "Test family", questions: 50 });
  const code = made.data?.code;
  check("make a code", made.status === 200 && /^WONDER-[2-9A-HJKMNP-Z]{4}(-[2-9A-HJKMNP-Z]{4}){2}$/.test(code || ""), JSON.stringify(made.data));

  check("bad code refused", (await post("/balance", { code: "WONDER-2222-2222-2222" })).status === 401);
  const bal = await post("/balance", { code: code.toLowerCase().replace(/-/g, " ") });
  check("code works even typed lower-case with spaces", bal.status === 200 && bal.data.remaining === 50, JSON.stringify(bal.data));

  const evil = await fetch(W + "/ask", { method: "POST", headers: { "Content-Type": "application/json", Origin: "https://evil.example" }, body: "{}" });
  check("other websites blocked", evil.status === 403);
  const pre = await fetch(W + "/ask", { method: "OPTIONS", headers: { Origin: ORIGIN, "Access-Control-Request-Method": "POST" } });
  check("browser permission check passes for the app's site", pre.status === 204 && pre.headers.get("access-control-allow-origin") === ORIGIN);

  const r1 = await ask(code, [
    { question: "Why is the sky blue?", wonder: "Fact <b>about</b> light", followUpOf: "" },
    { question: "How far away is the moon?" },
  ]);
  check("two questions answered", r1.status === 200 && r1.data.answers.length === 2 && r1.data.remaining === 48, JSON.stringify(r1.data));
  check("CORS header on answer", r1.headers.get("access-control-allow-origin") === ORIGIN);
  const log = JSON.parse(fs.readFileSync("/tmp/mock-log.json", "utf8"));
  const opusCalls = log.filter((l) => l.body.model === "claude-opus-5-5");
  const opus = opusCalls[0];
  check("one answer call per question, plus one retry when a site can't be read", opusCalls.length === 3);
  const retry = opusCalls.filter((l) => l.body.messages[0].content.includes("moon"));
  check("retry drops only the site the AI service named",
    retry.length === 2 && retry[0].body.tools[0].allowed_domains.includes("nature.com")
    && !retry[1].body.tools[0].allowed_domains.includes("nature.com") && retry[1].body.tools[0].allowed_domains.includes("nasa.gov"));
  check("answer call uses fallback + medium effort + trusted-site web search",
    opus && opus.body.fallbacks === "default" && String(opus.headers["anthropic-beta"]).includes("server-side-fallback-2026-07-01")
    && opus.body.output_config.effort === "medium" && !opus.body.output_config.format
    && opus.body.tools[0].type === "web_search_20250305" && opus.body.tools[0].max_uses === 3
    && opus.body.tools[0].allowed_domains.includes("nasa.gov") && !opus.body.tools[0].allowed_domains.includes("wikipedia.org"),
    JSON.stringify(opus?.body?.tools));
  const a0 = r1.data.answers[0];
  check("answer comes with its trusted sources, no duplicates or http links",
    JSON.stringify(a0.sources.map((x) => x.url)) === JSON.stringify(["https://science.nasa.gov/sky", "https://kids.britannica.com/sky"])
    && a0.sources[0].title === "Why is the sky blue? NASA", JSON.stringify(a0.sources));
  check("answer text keeps only what came after the search, with no links",
    !a0.answer.includes("Let me look") && !a0.answer.includes("http") && a0.answer.includes("See here."), a0.answer);
  check("page's HTML tags stripped from context", opus.body.messages[0].content.includes("Fact about light"));
  check("safety checks ran on questions and answers", log.filter((l) => l.body.model === "claude-haiku-5-5").length === 2);
  check("the key goes only to the AI server, from the helper", log.every((l) => l.headers.authorization === "Bearer test-not-a-real-key"));

  const r2 = await ask(code, [{ question: "BADQ tell me something rude" }, { question: "Do fish sleep?" }]);
  check("unsafe question blocked and still charged", r2.status === 200 && r2.data.blocked.join() === "0" && r2.data.charged.join() === "0" && r2.data.answers.length === 1 && r2.data.remaining === 46, JSON.stringify(r2.data));

  const small0 = (await admin("create", { label: "Blocked test", questions: 2 })).data.code;
  const rb = await ask(small0, [{ question: "BADQ only bad" }]);
  check("a request with only blocked questions still uses one up", rb.status === 200 && rb.data.blocked.join() === "0" && rb.data.charged.join() === "0" && rb.data.remaining === 1, JSON.stringify(rb.data));
  const r3 = await ask(code, [{ question: "BADA please" }]);
  check("unsafe answer withheld and refunded", r3.status === 200 && r3.data.answers.length === 0 && r3.data.blocked.join() === "0" && r3.data.charged.length === 0 && r3.data.remaining === 46, JSON.stringify(r3.data));

  const r4 = await ask(code, [{ question: "FAIL this one" }]);
  check("AI outage refunds the question", r4.status === 502 && r4.data.remaining === 46, JSON.stringify(r4.data));
  const r5 = await ask(code, [{ question: "REFUSE this one" }]);
  check("AI decline refunds the question", r5.status === 502 && r5.data.remaining === 46, JSON.stringify(r5.data));

  const r8 = await ask(code, [{ question: "NOSRC what is beyond the universe?" }, { question: "UNTRUSTED what about this?" }]);
  check("answers without a trusted source are held back and not charged",
    r8.status === 200 && r8.data.answers.length === 0 && r8.data.unsourced.join() === "0,1" && r8.data.remaining === 46, JSON.stringify(r8.data));
  const before = JSON.parse(fs.readFileSync("/tmp/mock-log.json", "utf8")).length;
  const r9 = await ask(code, [{ question: "PAUSE a long search?" }]);
  const resumed = JSON.parse(fs.readFileSync("/tmp/mock-log.json", "utf8")).slice(before).filter((l) => l.body.model === "claude-opus-5-5");
  check("a paused search is resumed and finished", r9.status === 200 && r9.data.answers.length === 1 && r9.data.remaining === 45
    && resumed.length === 2 && resumed[1].body.container === "container_1" && resumed[1].body.messages.length === 2, JSON.stringify(r9.data));

  check("six questions at once refused", (await ask(code, Array(6).fill({ question: "hi?" }))).data.error === "too_many_questions");
  check("empty question refused", (await ask(code, [{ question: "   " }])).status === 400);

  const small = (await admin("create", { label: "Tiny", questions: 1 })).data.code;
  const r6 = await ask(small, [{ question: "One?" }, { question: "Two?" }]);
  check("not enough questions left", r6.status === 402 && r6.data.error === "not_enough_questions", JSON.stringify(r6.data));

  const r7 = await ask(code, [{ question: "A?" }, { question: "B?" }, { question: "C?" }]);
  check("monthly limit stops everything (limit 8, 7 used: answered, no-source and blocked answers all count)", r7.status === 503 && r7.data.error === "monthly_limit", JSON.stringify(r7.data));

  const tu = await admin("topup", { code, add: 10 });
  check("top up adds questions", tu.status === 200 && tu.data.remaining === 55, JSON.stringify(tu.data));
  await admin("active", { code, active: false });
  check("switched-off code stops working", (await post("/balance", { code })).status === 401);
  await admin("active", { code, active: true });
  check("switched back on works", (await post("/balance", { code })).status === 200);

  const list = await admin("list", {});
  check("list shows codes and month count", list.data.codes.length === 3 && list.data.month.used === 7, JSON.stringify(list.data.month));
  const cost = list.data.cost;
  check("cost meter: 9 answer calls at 11 cents each, 4 answered, 2 without a source, 3 blocked",
    cost && Math.abs(cost.dollars - 0.99) < 0.005 && cost.answered === 4 && cost.unsourced === 2 && cost.blocked === 3
    && cost.searches === 9 && Math.abs(cost.perAnswered - 0.2475) < 0.002, JSON.stringify(cost));
  const un = list.data.unanswered || [];
  check("unanswered list: blocked questions, blocked answers and no-source questions, newest first",
    un.map((u) => u.kind).join() === "no_source,no_source,answer_blocked,question_blocked,question_blocked"
    && un[3].question.startsWith("BADQ") && un[4].question.startsWith("BADQ") && un[2].question.startsWith("BADA") && un.some((u) => u.question.startsWith("NOSRC")), JSON.stringify(un));
  check("unanswered list holds no code or family", !JSON.stringify(un).includes("WONDER-") && !JSON.stringify(un).includes("Test family")
    && un.every((u) => Object.keys(u).sort().join() === "followUpOf,kind,question,t"));

  let last;
  for (let i = 0; i < 12; i++) last = await post("/balance", { code: "WONDER-3333-3333-333" + (i % 9 + 2) });
  check("too many wrong codes locks out for an hour", last.status === 429);
  check("locked-out visitor can't use a real code either", (await post("/balance", { code })).status === 429);
} catch (e) {
  console.error(e); failures++;
} finally {
  dev.kill("SIGTERM"); mock.kill("SIGTERM"); try { (await import("node:child_process")).execSync("pkill -x workerd; true"); } catch {}
  console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
  setTimeout(() => process.exit(failures ? 1 : 0), 500);
}
