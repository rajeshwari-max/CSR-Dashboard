import assert from "node:assert/strict";
import { test } from "node:test";

process.env.LLM_PROVIDER = "openai";
process.env.LLM_MODEL = "gpt-6-luna";
process.env.LLM_API_KEY = "test-key-not-real";
const { askLlm } = await import("@/lib/llm");

test("OpenAI chatbot uses the Responses API without storing requests", async () => {
  const previousFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async (url, options) => {
    called = true;
    assert.equal(url, "https://api.openai.com/v1/responses");
    const request = JSON.parse(options.body);
    assert.equal(request.model, "gpt-6-luna");
    assert.equal(request.store, false);
    assert.match(request.input, /CSR/);
    return new Response(JSON.stringify({ output: [{ type: "message", content: [{ type: "output_text", text: "The records show ₹12 Cr." }] }] }), { status: 200 });
  };
  try {
    assert.equal(await askLlm("Explain this CSR figure"), "The records show ₹12 Cr.");
    assert.ok(called);
  } finally {
    globalThis.fetch = previousFetch;
  }
});
