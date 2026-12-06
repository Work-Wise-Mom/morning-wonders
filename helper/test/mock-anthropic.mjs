// A pretend AI server for tests. It never calls the real API.
import http from "node:http";
import fs from "node:fs";
const log = [];
const server = http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const b = JSON.parse(body || "{}");
    log.push({ url: req.url, headers: req.headers, body: b });
    fs.writeFileSync(process.env.MOCK_LOG || "/tmp/mock-log.json", JSON.stringify(log, null, 1));
    const user = b.messages?.[0]?.content || "";
    const send = (content, stop = "end_turn", extra = {}) => {
      res.writeHead(200, { "content-type": "application/json", "request-id": "req_test" });
      res.end(JSON.stringify({ id: "msg_test", type: "message", role: "assistant", model: b.model,
        content, stop_reason: stop, ...extra,
        usage: b.model === "claude-haiku-5-5" ? { input_tokens: 10, output_tokens: 10 }
          : { input_tokens: 20000, output_tokens: 1000, server_tool_use: { web_search_requests: 1 } } }));
    };
    const reply = (obj, stop) => send([{ type: "text", text: JSON.stringify(obj) }], stop);
    if (b.model === "claude-haiku-5-5") {
      const items = [...user.matchAll(/<item index="(\d+)">\n([\s\S]*?)\n<\/item>/g)];
      const screeningQuestions = b.system.includes("screen questions");
      return reply({ results: items.map((m) => ({ index: +m[1],
        ok: screeningQuestions ? !m[2].includes("BADQ") : !m[2].includes("UNSAFE") })) });
    }
    // Answer model: one question per request, with web search.
    const q = (user.match(/<question>\n([\s\S]*?)\n<\/question>/) || [])[1] || "";
    if (q.includes("FAIL")) { res.writeHead(500, { "content-type": "application/json" }); return res.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "boom" } })); }
    // A site that stopped letting the AI read it: the real API refuses the whole request.
    if (q.includes("moon") && (b.tools?.[0]?.allowed_domains || []).includes("nature.com")) {
      res.writeHead(400, { "content-type": "application/json" });
      return res.end(JSON.stringify({ type: "error", error: { type: "invalid_request_error",
        message: "The following domains are not accessible to our user agent: ['nature.com']. Read more: https://example.test" } }));
    }
    if (q.includes("REFUSE")) return send([{ type: "text", text: "" }], "refusal");
    const search = [
      { type: "text", text: "Let me look that up. https://bad.example" },
      { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: q } },
      { type: "web_search_tool_result", tool_use_id: "srvtoolu_1", content: [
        { type: "web_search_result", url: "https://science.nasa.gov/sky", title: "Sky", encrypted_content: "x", page_age: null }] },
    ];
    // PAUSE: first call pauses, the resumed call (2 messages) finishes.
    if (q.includes("PAUSE") && b.messages.length === 1) return send(search.slice(0, 2), "pause_turn", { container: { id: "container_1" } });
    if (q.includes("NOSRC")) return send([...search, { type: "text", text: "NO_SOURCE" }]);
    if (q.includes("UNTRUSTED")) return send([...search, { type: "text", text: "Here is an answer.",
      citations: [{ type: "web_search_result_location", url: "https://random-blog.example/post", title: "Blog", cited_text: "x", encrypted_index: "x" }] }]);
    const answer = q.includes("BADA") ? "UNSAFE text" : `**Great question!** You asked: ${q} <img src=x onerror=alert(1)>`;
    send([...search,
      { type: "text", text: answer + " Light scatters ", citations: null },
      { type: "text", text: "in the air. See [here](https://x.example).", citations: [
        { type: "web_search_result_location", url: "https://science.nasa.gov/sky#top", title: "Why is the sky blue? <b>NASA</b>", cited_text: "x", encrypted_index: "x" },
        { type: "web_search_result_location", url: "https://science.nasa.gov/sky", title: "dup", cited_text: "x", encrypted_index: "x" },
        { type: "web_search_result_location", url: "http://www.britannica.com/old", title: "not https", cited_text: "x", encrypted_index: "x" },
        { type: "web_search_result_location", url: "https://kids.britannica.com/sky", title: "Britannica Kids", cited_text: "x", encrypted_index: "x" }] }]);
  });
});
server.listen(+process.env.MOCK_PORT || 8788, () => console.log("mock ready"));
