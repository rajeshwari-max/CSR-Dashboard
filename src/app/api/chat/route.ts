import { NextResponse } from "next/server";

import { buildChatFactPack, GREETING_REPLY, routeQuestion } from "@/lib/chat-router";
import { cachedLlm, answerQuestion as askModel, llmAvailable, llmModel } from "@/lib/llm";
import { getDataset } from "@/lib/dataset";
import { answerQuestion as askLocal, nlqCapabilities } from "@/lib/nlq";
import { questionYearRange, retrieveLocally } from "@/lib/local-retrieval";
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
        answer: /\bsource:/i.test(local.answer) ? local.answer : `${local.answer}\nSource: MCA project-level CSR filings`,
        facts: local.understood ? local.facts : { supports: nlqCapabilities() },
        model: "built-in query engine",
        source: "deterministic",
        route: route.use === "engine" ? route.reason : "no model configured",
      });
    }

    // Unknown shapes can use the paid API only when explicitly enabled.
    if (process.env.CHAT_API_ENABLED === "true" && llmAvailable()) {
      try {
        // A year range named in the question ("FY 2022-23 to FY 2024-25") narrows the data the model sees.
        const range = questionYearRange(question);
        const modelFilters = Array.isArray(range) && range.length ? { ...filters, years: range } : filters;
        const scope = describeFilters(modelFilters) || "All companies, FY 2020-21 to FY 2024-25";
        const pack = buildChatFactPack(question, modelFilters, scope);
        const result = await cachedLlm(
          `chat:v4:${getDataset().generatedAt}:${llmModel()}:${body.query ?? ""}:${question.toLowerCase()}`,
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
      answer: [
        "# I couldn't answer that one reliably",
        "Try naming what you want to look at (a company, state, district, industry sector or Schedule VII area) and, if needed, a financial year. For example:",
        "- How much was spent on Health Care in FY 2024-25?",
        "- Compare Education and Livelihood Enhancement Projects year by year",
        "- Top 5 states for Environmental Sustainability",
        "- Average CSR spent per project in Maharashtra",
        "> I can work out CSR spent, project and company counts, comparisons, trends, averages, rankings and unspent CSR from company reports.",
      ].join("\n"),
      facts: { supports: nlqCapabilities(), reason: route.reason },
      model: "local CSR retrieval", source: "deterministic", understood: false,
    });
  } catch (error) {
    return handleRouteError(error);
  }
}
