"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  Area,
  ComposedChart,
  CartesianGrid,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  Bot,
  CircleAlert,
  Cpu,
  FileText,
  Info,
  Lightbulb,
  Loader2,
  Send,
  Sparkles,
  TrendingUp,
} from "lucide-react";

import { AXIS_PROPS, TOOLTIP_STYLES, xTitle, yTitle } from "@/components/charts/chart-theme";
import { ChartCard } from "@/components/charts/chart-card";
import { PageFrame, SectionLabel } from "@/components/shared/page-frame";
import { useDashboardFilters, useMeta } from "@/components/shared/use-dashboard-filters";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ExportMenu } from "@/components/shared/export-menu";
import { postJson, useApi } from "@/lib/api";
import { formatCompact, formatCrore, formatSignedPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useFilterStore } from "@/store/filters";
import type { ChatResponse, InsightSeverity, InsightsResponse } from "@/types";

interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  source?: "deterministic" | "llm";
  model?: string | null;
  cached?: boolean;
  limited?: boolean;
}

const SEVERITY_STYLES: Record<InsightSeverity, string> = {
  positive: "border-success/30 bg-success/5",
  neutral: "border-border bg-card",
  warning: "border-amber-500/40 bg-amber-500/5",
  critical: "border-destructive/40 bg-destructive/5",
};

const SEVERITY_ICON: Record<InsightSeverity, React.ElementType> = {
  positive: BadgeCheck,
  neutral: Lightbulb,
  warning: AlertTriangle,
  critical: CircleAlert,
};

const SUGGESTED = [
  "How many Health Care projects were reported in FY 2024-25?",
  "How much was spent on Livelihood Enhancement Projects in FY 2024-25?",
  "Which states received the most Health Care CSR funding?",
  "Compare Health Care and Livelihood Enhancement Projects spending over five years.",
];

type AnswerBlock =
  | { kind: "headline" | "heading" | "note" | "source" | "para"; text: string }
  | { kind: "bullet"; text: string; marker: string | null }
  | { kind: "stats"; items: { label: string; value: string; note: string }[] }
  | { kind: "table"; rows: string[][] };

/** Splits an answer into display blocks. Supports a small markdown subset plus "::: Label | Value | note" stat tiles. */
function parseAnswer(text: string): AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  const lines = text.replace(/\r/g, "").trim().split(/\n+/).map((line) => line.trim()).filter(Boolean);
  lines.forEach((line, index) => {
    const last = blocks.at(-1);
    if (/^\|.*\|$/.test(line)) {
      if (/^\|[\s:|-]+\|$/.test(line)) return; // the | --- | divider row
      const cells = line.replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
      if (last?.kind === "table") last.rows.push(cells);
      else blocks.push({ kind: "table", rows: [cells] });
      return;
    }
    const tile = /^:::\s*(.+)$/.exec(line);
    if (tile) {
      const [label = "", value = "", note = ""] = tile[1].split("|").map((part) => part.trim());
      if (last?.kind === "stats") last.items.push({ label, value, note });
      else blocks.push({ kind: "stats", items: [{ label, value, note }] });
      return;
    }
    const heading = /^(#{1,4})\s+(.+)$/.exec(line);
    if (heading) {
      blocks.push({ kind: heading[1].length === 1 || (index === 0 && heading[1].length <= 2) ? "headline" : "heading", text: heading[2].replace(/\*\*/g, "") });
      return;
    }
    if (/^>\s?/.test(line)) { blocks.push({ kind: "note", text: line.replace(/^>\s?/, "") }); return; }
    if (/^\*{0,2}sources?:?\*{0,2}:?\s/i.test(line)) { blocks.push({ kind: "source", text: line.replace(/^\*{0,2}sources?:?\*{0,2}:?\s*/i, "") }); return; }
    const bullet = /^(?:[-*•]|(\d+)[.)])\s+(.+)$/.exec(line);
    if (bullet) { blocks.push({ kind: "bullet", text: bullet[2], marker: bullet[1] ?? null }); return; }
    blocks.push({ kind: "para", text: line });
  });
  return blocks;
}

function ChatAnswer({ text }: { text: string }) {
  const inline = (value: string) => value.split(/(\*\*[^*]+\*\*)/g).map((part, index) =>
    part.startsWith("**") && part.endsWith("**")
      ? <strong key={index} className="font-semibold text-foreground">{part.slice(2, -2)}</strong>
      : <React.Fragment key={index}>{part}</React.Fragment>,
  );
  const blocks = parseAnswer(text);
  return (
    <div className="space-y-3">
      {blocks.map((block, index) => {
        switch (block.kind) {
          case "headline":
            return <p key={index} className="text-[15px] font-semibold leading-snug text-foreground">{inline(block.text)}</p>;
          case "heading":
            return (
              <p key={index} className="flex items-center gap-2 pt-1 text-[11px] font-semibold uppercase tracking-wider text-primary">
                <span aria-hidden="true" className="h-px w-3 bg-primary/60" />
                {block.text}
              </p>
            );
          case "stats":
            return (
              <div key={index} className={cn("grid gap-2", block.items.length >= 4 ? "grid-cols-2 lg:grid-cols-4" : block.items.length === 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2")}>
                {block.items.map((item, i) => (
                  <div key={i} className="rounded-lg border border-border bg-background px-3 py-2.5">
                    <p className="text-[11px] font-medium text-muted-foreground">{item.label}</p>
                    <p className="numeric mt-0.5 text-base font-semibold leading-tight text-foreground">{inline(item.value)}</p>
                    {item.note ? <p className="mt-0.5 text-[11px] leading-snug text-muted-foreground">{inline(item.note)}</p> : null}
                  </div>
                ))}
              </div>
            );
          case "table": {
            const [head, ...body] = block.rows;
            const numericCol = (i: number) => body.some((row) => /^[₹\d+−-]/.test(row[i] ?? "")) && i > 0;
            return (
              <div key={index} className="overflow-x-auto rounded-lg border border-border bg-background">
                <table className="w-full border-collapse text-[13px]">
                  <thead>
                    <tr className="bg-primary/5">
                      {head.map((cell, i) => (
                        <th key={i} className={cn("whitespace-nowrap px-3 py-2 text-left text-[12px] font-semibold text-foreground", numericCol(i) && "text-right")}>
                          {inline(cell)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {body.map((row, r) => (
                      <tr key={r} className="border-t border-border even:bg-muted/30">
                        {row.map((cell, i) => (
                          <td
                            key={i}
                            className={cn(
                              "px-3 py-2 align-top",
                              i === 0 && "font-medium text-foreground",
                              numericCol(i) && "numeric whitespace-nowrap text-right",
                              /^difference$/i.test(head[i] ?? "") && "text-[12px] text-muted-foreground",
                            )}
                          >
                            {inline(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          }
          case "bullet":
            return (
              <div key={index} className="flex gap-2.5 pl-0.5">
                {block.marker ? (
                  <span aria-hidden="true" className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">{block.marker}</span>
                ) : (
                  <span aria-hidden="true" className="mt-[7px] size-1.5 shrink-0 rounded-full bg-primary" />
                )}
                <p>{inline(block.text)}</p>
              </div>
            );
          case "note":
            return (
              <div key={index} className="flex gap-2 rounded-lg border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-[12.5px] leading-relaxed text-foreground/85">
                <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
                <p>{inline(block.text)}</p>
              </div>
            );
          case "source":
            return (
              <p key={index} className="flex items-center gap-1.5 border-t border-border pt-2 text-[11px] text-muted-foreground">
                <FileText aria-hidden="true" className="size-3.5 shrink-0" />
                <span>Source: {inline(block.text)}</span>
              </p>
            );
          default:
            return <p key={index}>{inline(block.text)}</p>;
        }
      })}
    </div>
  );
}

export function AiInsightsView() {
  const { filters, filterQuery, scope } = useDashboardFilters();
  const apply = useFilterStore((state) => state.apply);
  const router = useRouter();
  const meta = useMeta();

  const [narrate, setNarrate] = React.useState(false);
  const insights = useApi<InsightsResponse>(`/api/insights?${filterQuery}${narrate ? "&narrate=1" : ""}`);

  const [question, setQuestion] = React.useState("");
  const [thread, setThread] = React.useState<ChatMessage[]>([]);
  const [asking, setAsking] = React.useState(false);

  const ask = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || asking) return;
    setThread((current) => [...current, { role: "user", text: trimmed }]);
    setQuestion("");
    setAsking(true);
    try {
      const response = await postJson<ChatResponse>("/api/chat", { question: trimmed, query: filterQuery });
      setThread((current) => [
        ...current,
        { role: "assistant", text: response.answer, source: response.source, model: response.model, cached: response.cached, limited: response.limited },
      ]);
    } catch {
      setThread((current) => [
        ...current,
        { role: "assistant", text: "The request failed. Please try again or check the server logs." },
      ]);
    } finally {
      setAsking(false);
    }
  };

  const data = insights.data;
  const forecastData = data?.forecast.points ?? [];

  return (
    <PageFrame
      title="AI-powered Insights"
      subtitle={`Computed from the current selection · ${scope}`}
      meta={meta.data}
      metaLoading={meta.isLoading}
      filters={filters}
      filterQuery={filterQuery}
      error={insights.error ?? meta.error}
      onRefresh={() => insights.refetch()}
      isRefreshing={insights.isValidating}
      actions={
        <>
        <ExportMenu filterQuery={filterQuery} label="Download" />
        {data?.llm.available ? (
          <Button
            variant={narrate ? "default" : "outline"}
            size="sm"
            onClick={() => setNarrate((value) => !value)}
            title="Ask the configured model to narrate these findings"
          >
            <Sparkles className="size-4" />
            {narrate ? "AI narration on" : "AI narration"}
          </Button>
        ) : null}
        </>
      }
    >
      <SectionLabel>Executive summary</SectionLabel>
      <Card>
        <CardHeader>
          <div>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="size-4 text-primary" />
              What the data says
            </CardTitle>
          </div>
          {data?.llm.available ? (
            <Badge variant="outline">{data.llm.model}</Badge>
          ) : null}
        </CardHeader>
        <CardContent className="space-y-2.5">
          {insights.isLoading ? (
            Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="h-4 w-full" />)
          ) : (
            <>
              {data?.summary.map((line) => (
                <p key={line} className="text-sm leading-relaxed">
                  {line}
                </p>
              ))}
              {data?.llm.narrative ? (
                <div className="mt-3 rounded-lg border border-primary/30 bg-accent/40 p-3">
                  <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-primary">
                    <Bot className="size-3.5" />
                    Model narration
                  </p>
                  <p className="whitespace-pre-wrap text-sm leading-relaxed">{data.llm.narrative}</p>
                </div>
              ) : null}
            </>
          )}
        </CardContent>
      </Card>

      <SectionLabel>Key trends &amp; predictions</SectionLabel>
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <ChartCard
          title="Amount Spent Trajectory and Projection"
          description={data?.forecast.method}
          className="xl:col-span-2"
          height={320}
          isLoading={insights.isLoading}
          error={insights.error}
          isEmpty={forecastData.length < 2}
        >
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={forecastData} margin={{ top: 8, right: 12, bottom: 18, left: 12 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="year" {...AXIS_PROPS} label={xTitle("Financial year", -14)} />
              <YAxis {...AXIS_PROPS} width={64} tickFormatter={(value: number) => formatCompact(value)} label={yTitle("CSR amount spent (₹ crore)")} />
              <Tooltip
                {...TOOLTIP_STYLES}
                formatter={(value: number, name: string) => [formatCrore(value), name]}
              />
              <Legend iconType="circle" iconSize={8} verticalAlign="top" height={30} />
              <Area
                dataKey="upper"
                name="Confidence band"
                stroke="none"
                fill="var(--c3)"
                fillOpacity={0.18}
                isAnimationActive={false}
              />
              <Area dataKey="lower" name=" " stroke="none" fill="var(--bg)" isAnimationActive={false} />
              <Line
                dataKey="spend"
                name="Actual"
                stroke="var(--c1)"
                strokeWidth={2.5}
                dot={{ r: 3 }}
                connectNulls
              />
              <Line
                dataKey="projected"
                name="Projected"
                stroke="var(--c3)"
                strokeWidth={2.5}
                strokeDasharray="6 4"
                dot={{ r: 3 }}
                connectNulls
              />
            </ComposedChart>
          </ResponsiveContainer>
        </ChartCard>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Projection Detail</CardTitle>
              <CardDescription>Estimated next-year CSR spent</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex items-baseline justify-between">
              <span className="text-xs text-muted-foreground">{data?.forecast.nextYear ?? "Next year"}</span>
              <span className="numeric text-lg font-semibold">
                {data?.forecast.nextYearSpend !== null && data?.forecast.nextYearSpend !== undefined
                  ? formatCrore(data.forecast.nextYearSpend)
                  : "—"}
              </span>
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 xl:grid-cols-3">
        {insights.isLoading
          ? Array.from({ length: 6 }).map((_, index) => <Skeleton key={index} className="h-40 w-full" />)
          : data?.insights.map((insight) => {
              const Icon = SEVERITY_ICON[insight.severity];
              return (
                <Card key={insight.id} className={cn("flex flex-col p-5", SEVERITY_STYLES[insight.severity])}>
                  <div className="flex items-start gap-2">
                    <Icon
                      className={cn(
                        "mt-0.5 size-4 shrink-0",
                        insight.severity === "critical" && "text-destructive",
                        insight.severity === "warning" && "text-amber-600",
                        insight.severity === "positive" && "text-success",
                        insight.severity === "neutral" && "text-primary",
                      )}
                    />
                    <div className="min-w-0">
                      <p className="text-[14px] font-semibold leading-snug">{insight.title}</p>
                      <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{insight.detail}</p>
                    </div>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    {insight.evidence.map((item) => (
                      <span
                        key={item.label}
                        className="inline-flex items-center gap-1 rounded-md bg-card/80 px-1.5 py-0.5 text-[10px] shadow-sm"
                      >
                        <span className="text-muted-foreground">{item.label}</span>
                        <span className="numeric font-semibold">{item.value}</span>
                      </span>
                    ))}
                  </div>
                  {insight.action ? (
                    <Button
                      variant="ghost"
                      size="xs"
                      className="mt-3 self-start"
                      onClick={() => (insight.action!.href ? router.push(insight.action!.href) : apply(insight.action!.filters))}
                    >
                      {insight.action.label}
                      <ArrowRight className="size-3" />
                    </Button>
                  ) : null}
                </Card>
              );
            })}
      </div>

      <SectionLabel>Anomaly detection</SectionLabel>
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Year-on-Year CSR Spent Outliers</CardTitle>
            <CardDescription>
              Entities whose change is at least 2 standard deviations from the typical move in this view
            </CardDescription>
          </div>
          <Badge variant="outline">{data?.anomalies.length ?? 0} flagged</Badge>
        </CardHeader>
        <CardContent className="px-0">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="min-w-48">Entity</TableHead>
                <TableHead>Year</TableHead>
                <TableHead className="text-right">Previous</TableHead>
                <TableHead className="text-right">Actual</TableHead>
                <TableHead className="text-right">Change</TableHead>
                <TableHead className="text-right">z-score</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(data?.anomalies ?? []).length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={6} className="py-10 text-center text-sm text-muted-foreground">
                    {insights.isLoading ? "Scanning…" : "No statistically unusual movements in this view."}
                  </TableCell>
                </TableRow>
              ) : (
                data?.anomalies.map((row) => (
                  <TableRow key={`${row.name}-${row.year}`}>
                    <TableCell className="text-[13px] font-medium">{row.name}</TableCell>
                    <TableCell className="numeric text-xs text-muted-foreground">{row.year}</TableCell>
                    <TableCell className="numeric text-right text-[13px]">{formatCrore(row.expected)}</TableCell>
                    <TableCell className="numeric text-right text-[13px]">{formatCrore(row.value)}</TableCell>
                    <TableCell className="text-right">
                      <Badge variant={row.direction === "spike" ? "success" : "danger"}>
                        {formatSignedPercent(row.deviationPct)}
                      </Badge>
                    </TableCell>
                    <TableCell className="numeric text-right text-[13px]">{row.zScore.toFixed(2)}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <SectionLabel>Recommendations</SectionLabel>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <div>
              <CardTitle>Suggested Actions</CardTitle>
              <CardDescription>Derived from the gaps detected above</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            {(data?.recommendations ?? []).length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {insights.isLoading ? "Analysing…" : "No material issues detected in this view."}
              </p>
            ) : (
              data?.recommendations.map((item) => (
                <div key={item.title} className="rounded-lg border border-border p-3">
                  <p className="text-[13px] font-semibold">{item.title}</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{item.detail}</p>
                  <Badge variant="muted" className="mt-2">
                    {item.impact}
                  </Badge>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div>
              <CardTitle>Data Quality</CardTitle>
              <CardDescription>What to keep in mind when quoting these numbers</CardDescription>
            </div>
          </CardHeader>
          <CardContent className="space-y-2">
            {data?.dataQuality.map((note) => (
              <div key={note.label} className="flex items-start justify-between gap-3 border-b border-border pb-2 last:border-0">
                <span className="text-xs text-muted-foreground">{note.label}</span>
                <span
                  className={cn(
                    "min-w-0 max-w-[62%] text-right text-[12px] font-medium",
                    note.severity === "warning" && "text-amber-600",
                    note.severity === "positive" && "text-success",
                  )}
                >
                  {note.value}
                </span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <SectionLabel>Chat with the dashboard</SectionLabel>
      <Card>
        <CardHeader>
          <div>
            <CardTitle>Natural Language Search</CardTitle>
            <CardDescription>
              CSR figures come from the loaded records and current filters. Supported calculations run locally; when enabled, AI helps explain other questions using a data fact pack. If the data cannot support an answer, ask a more specific question.
            </CardDescription>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="max-h-[28rem] space-y-3 overflow-y-auto">
            {thread.length === 0 ? (
              <div className="flex flex-wrap gap-2">
                {SUGGESTED.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => void ask(suggestion)}
                    className="rounded-full border border-border px-3 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            ) : (
              thread.map((message, index) => (
                <div
                  key={index}
                  className={cn(
                    "rounded-xl text-sm leading-relaxed",
                    message.role === "user"
                      ? "ml-auto max-w-[80%] bg-primary px-4 py-2.5 text-primary-foreground"
                      : "max-w-[94%] border border-border bg-card px-5 py-4 text-foreground shadow-sm",
                  )}
                >
                  {message.role === "assistant" ? <ChatAnswer text={message.text} /> : <p className="whitespace-pre-wrap">{message.text}</p>}
                  {message.role === "assistant" && message.source ? (
                    <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
                      <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium", message.source === "llm" ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground")}>
                        {message.source === "llm" ? <Sparkles aria-hidden="true" className="size-3" /> : <Cpu aria-hidden="true" className="size-3" />}
                        {message.source === "llm" ? `Answered by ${message.model ?? "the AI model"}` : "Built-in engine"}
                      </span>
                      <span>{message.source === "llm" ? (message.cached ? "Saved answer, no extra cost" : "Uses API credits") : "Exact figures from the data · no API cost"}</span>
                    </p>
                  ) : null}
                </div>
              ))
            )}
            {asking ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                Thinking…
              </div>
            ) : null}
          </div>

          <form
            onSubmit={(event) => {
              event.preventDefault();
              void ask(question);
            }}
            className="flex items-center gap-2"
          >
            <input
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              placeholder="Ask about this selection…"
              aria-label="Ask a question about the data"
              className="h-9 flex-1 rounded-lg border border-input bg-card px-3 text-sm shadow-sm outline-none focus:ring-2 focus:ring-ring"
            />
            <Button type="submit" size="sm" disabled={asking || !question.trim()}>
              <Send className="size-4" />
              Ask
            </Button>
          </form>
        </CardContent>
      </Card>
    </PageFrame>
  );
}
