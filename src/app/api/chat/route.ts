import { NextResponse } from "next/server";

import { buildChatFactPack, GREETING_REPLY, routeQuestion } from "@/lib/chat-router";
import { cachedLlm, answerQuestion as askModel, llmAvailable, llmModel } from "@/lib/llm";
import { getDataset } from "@/lib/dataset";
import { answerQuestion as askLocal, nlqCapabilities } from "@/lib/nlq";
import { retrieveLocally } from "@/lib/local-retrieval";
import { describeFilters, paramsToFilters } from "@/lib/query";
import { handleRouteError } from "../_lib";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/**
 * POST /api/chat  { question, filters }
 *
 * Exact calculations use local retrieval. An optional model explains facts
 * already computed from the loaded data when local retrieval cannot answer.
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { question?: string; query?: string };
    const question = (body.question ?? "").trim().slice(0, 500);
    if (!question) {
      return NextResponse.json({ error: "Empty question" }, { status: 400 });
    }

    const filters = paramsToFilters(new URLSearchParams(body.query ?? ""));
    const retrieved = retrieveLocally(question, filters);
    if (retrieved) return NextResponse.json({ available: true, answer: retrieved.answer, facts: retrieved.facts, model: "local CSR retrieval", source: "deterministic", understood: retrieved.understood });
    const local = askLocal(question, filters);
    const route = routeQuestion(question, local);

    if (route.use === "greeting") {
      return NextResponse.json({ available: true, answer: GREETING_REPLY, facts: {}, model: "built-in query engine", source: "deterministic" });
    }

    // 1. The built-in engine can answer this shape correctly: free, instant, exact.
    if (route.use === "engine") {
      return NextResponse.json({
        available: true,
        answer: local.answer,
        facts: local.understood ? local.facts : { supports: nlqCapabilities() },
        model: "built-in query engine",
        source: "deterministic",
        route: route.use === "engine" ? route.reason : "no model configured",
      });
    }

    // Unknown shapes can use the paid API only when explicitly enabled.
    if (process.env.CHAT_API_ENABLED === "true" && llmAvailable()) {
      try {
        const scope = describeFilters(filters) || "All companies, all years";
        const pack = buildChatFactPack(question, filters, scope);
        const result = await cachedLlm(
          `chat:v2:${getDataset().generatedAt}:${llmModel()}:${body.query ?? ""}:${question.toLowerCase()}`,
          () => askModel(question, pack),
        );
        if (result?.text) {
          return NextResponse.json({
            available: true, answer: result.text, facts: { scope, source: "Loaded CSR dataset" },
            model: llmModel(), source: "llm", cached: result.cached,
          });
        }
      } catch (error) {
        console.error("[chat] Model request failed", error instanceof Error ? error.message : "unknown error");
      }
    }

    // If the API is absent, limited or unavailable, ask for a supported query.
    return NextResponse.json({
      available: true,
      answer: "I cannot answer that reliably from the available CSR records. Please name a company, sector, domain, state or district, and specify a metric and financial year if needed. I can calculate spend, project and company counts, comparisons, trends, averages, and company-annexure unspent CSR.",
      facts: { supports: nlqCapabilities(), reason: route.reason },
      model: "local CSR retrieval", source: "deterministic", understood: false,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
