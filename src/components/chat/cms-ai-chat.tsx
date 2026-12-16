"use client";

import * as React from "react";
import { ChevronDown, Cpu, Download, FileText, Info, ListChecks, Loader2, Send, Sparkles, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useChatStore, type ChatMessage } from "@/store/chat";

const askedAtLabel = (iso?: string) => {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

export const SUGGESTED = [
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
export function parseAnswer(text: string): AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  // Model output can carry invisible characters, full-width pipes or bold around a table row; clean those first.
  const lines = text.replace(/\r/g, "").replace(/[\u200b-\u200d\ufeff]/g, "").replace(/\uff5c/g, "|").trim().split(/\n+/)
    .map((line) => line.trim().replace(/^\*\*(\|.*\|)\*\*$/, "$1")).filter(Boolean);
  lines.forEach((line, index) => {
    const last = blocks.at(-1);
    if (/^\|.*\|/.test(line) && (line.match(/\|/g)?.length ?? 0) >= 3) {
      if (/^\|[\s:|-]+\|?$/.test(line)) return; // the | --- | divider row
      const cells = line.replace(/^\|/, "").replace(/\|\s*$/, "").split("|").map((cell) => cell.trim());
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

export function ChatAnswer({ text, compact = false }: { text: string; compact?: boolean }) {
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
              <div key={index} className={cn("grid gap-2", compact ? "grid-cols-2" : block.items.length >= 4 ? "grid-cols-2 lg:grid-cols-4" : block.items.length === 3 ? "grid-cols-1 sm:grid-cols-3" : "grid-cols-2")}>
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
            const [fullHead, ...fullBody] = block.rows;
            // In the narrow side panel, the Difference column moves under each row's label.
            const diffIdx = compact && fullHead.length > 3 && /^difference$/i.test(fullHead.at(-1) ?? "") ? fullHead.length - 1 : -1;
            const head = diffIdx >= 0 ? fullHead.slice(0, diffIdx) : fullHead;
            const body = diffIdx >= 0 ? fullBody.map((row) => row.slice(0, diffIdx)) : fullBody;
            const diffOf = (r: number) => (diffIdx >= 0 ? fullBody[r]?.[diffIdx] : undefined);
            const numericCol = (i: number) => body.some((row) => /^[₹\d+−-]/.test(row[i] ?? "")) && i > 0;
            return (
              <div key={index} className="overflow-x-auto rounded-lg border border-border bg-background">
                <table className={cn("w-full border-collapse", compact ? "table-fixed text-[11.5px]" : "text-[13px]")}>
                  <thead>
                    <tr className="bg-primary/5">
                      {head.map((cell, i) => (
                        <th key={i} style={compact && i === 0 ? { width: head.length > 2 ? "40%" : "55%" } : undefined} className={cn("break-words px-3 py-2 text-left font-semibold text-foreground", compact ? "px-2 text-[11px]" : "whitespace-nowrap text-[12px]", numericCol(i) && "text-right")}>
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
                              compact ? "whitespace-normal break-words px-2 py-1.5 align-top" : "px-3 py-2 align-top",
                              !numericCol(i) && "whitespace-normal",
                              i === 0 && "font-medium text-foreground",
                              numericCol(i) && cn("numeric text-right", !compact && "whitespace-nowrap"),
                              /^difference$/i.test(head[i] ?? "") && cn("text-muted-foreground", compact ? "min-w-[7.5rem] text-[11px]" : "text-[12px]"),
                            )}
                          >
                            {inline(cell)}
                            {i === 0 && diffOf(r) ? <span className="mt-0.5 block text-[10.5px] font-normal leading-snug text-muted-foreground">{inline(diffOf(r)!)}</span> : null}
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

/* ---------------------------------------------------------------- downloads */

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const inlineHtml = (value: string) => escapeHtml(value).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");

/** The same answer layout as the chat, as plain HTML for a file someone can open in any browser. */
function answerHtml(text: string): string {
  return parseAnswer(text).map((block) => {
    switch (block.kind) {
      case "headline": return `<h3>${inlineHtml(block.text)}</h3>`;
      case "heading": return `<h4>${inlineHtml(block.text)}</h4>`;
      case "stats": return `<div class="stats">${block.items.map((i) => `<div class="stat"><span>${inlineHtml(i.label)}</span><b>${inlineHtml(i.value)}</b>${i.note ? `<small>${inlineHtml(i.note)}</small>` : ""}</div>`).join("")}</div>`;
      case "table": {
        const [head, ...body] = block.rows;
        return `<table><thead><tr>${head.map((c) => `<th>${inlineHtml(c)}</th>`).join("")}</tr></thead><tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inlineHtml(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
      }
      case "bullet": return `<p class="bullet">${block.marker ? `${escapeHtml(block.marker)}. ` : "• "}${inlineHtml(block.text)}</p>`;
      case "note": return `<p class="note">${inlineHtml(block.text)}</p>`;
      case "source": return `<p class="source">Source: ${inlineHtml(block.text)}</p>`;
      default: return `<p>${inlineHtml(block.text)}</p>`;
    }
  }).join("\n");
}

function saveFile(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const today = () => new Date().toISOString().slice(0, 10);
const exportedLabel = () => new Date().toLocaleString("en-IN", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Pairs each question with the answer that followed it. */
function pairs(thread: ChatMessage[]) {
  const out: { question: ChatMessage; answer?: ChatMessage }[] = [];
  for (const message of thread) {
    if (message.role === "user") out.push({ question: message });
    else if (out.length && !out.at(-1)!.answer) out.at(-1)!.answer = message;
  }
  return out;
}

export function downloadConversation(thread: ChatMessage[]) {
  const items = pairs(thread).map(({ question, answer }, i) => `
<section>
  <p class="q"><span>Q${i + 1}</span>${escapeHtml(question.text)}</p>
  <p class="meta">${[askedAtLabel(question.askedAt), question.scope ? `Filters: ${escapeHtml(question.scope)}` : ""].filter(Boolean).join(" · ")}</p>
  <div class="a">${answer ? answerHtml(answer.text) : "<p><em>No answer was received.</em></p>"}
  ${answer?.source ? `<p class="by">${answer.source === "llm" ? `Answered by ${escapeHtml(answer.model ?? "the AI model")}` : "Answered by the built-in engine (exact figures from the data)"}</p>` : ""}</div>
</section>`).join("\n");
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>CMS AI conversation – ${today()}</title>
<style>
body{font-family:-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#1f2937;max-width:880px;margin:32px auto;padding:0 20px;line-height:1.55;font-size:14px}
header{border-bottom:3px solid #7a3e9d;padding-bottom:12px;margin-bottom:24px}header h1{margin:0;color:#5b2a7a;font-size:22px}header p{margin:4px 0 0;color:#6b7280;font-size:12.5px}
section{border:1px solid #e5e7eb;border-radius:10px;padding:16px 20px;margin:0 0 18px;page-break-inside:avoid}
.q{font-weight:600;font-size:15px;margin:0}.q span{display:inline-block;background:#7a3e9d;color:#fff;border-radius:6px;padding:1px 7px;margin-right:8px;font-size:12px}
.meta{color:#6b7280;font-size:11.5px;margin:4px 0 12px}h3{font-size:15px;margin:8px 0}h4{color:#7a3e9d;text-transform:uppercase;letter-spacing:.05em;font-size:11px;margin:14px 0 6px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px;margin:8px 0}.stat{border:1px solid #e5e7eb;border-radius:8px;padding:8px 10px}.stat span{display:block;color:#6b7280;font-size:11px}.stat b{display:block;font-size:15px}.stat small{color:#6b7280;font-size:11px}
table{border-collapse:collapse;width:100%;margin:8px 0;font-size:13px}th{background:#f5eefa;text-align:left}th,td{border:1px solid #e5e7eb;padding:6px 9px}
.bullet{margin:4px 0 4px 6px}.note{background:#fffbeb;border:1px solid #fde68a;border-radius:8px;padding:8px 10px;font-size:12.5px}.source,.by{color:#6b7280;font-size:11.5px;margin:6px 0 0}
@media print{body{margin:0}section{border-color:#ccc}}
</style></head><body>
<header><h1>CMS AI conversation</h1><p>CMS CSR Intelligence Dashboard · ${pairs(thread).length} questions · downloaded ${escapeHtml(exportedLabel())}. Figures are from MCA project-level CSR filings and company annual CSR reports, FY 2020-21 to FY 2024-25.</p></header>
${items}
</body></html>`;
  saveFile(`CMS-AI-conversation-${today()}.html`, html, "text/html;charset=utf-8");
}

export function downloadQuestions(thread: ChatMessage[]) {
  const questions = thread.filter((m) => m.role === "user");
  const text = [
    "CMS AI – saved questions",
    `CMS CSR Intelligence Dashboard · downloaded ${exportedLabel()}`,
    "",
    ...questions.map((q, i) => `${i + 1}. ${q.text}${q.askedAt ? `   (asked ${askedAtLabel(q.askedAt)})` : ""}`),
    "",
    "Tip: paste any of these into CMS AI on the dashboard to ask it again.",
  ].join("\r\n");
  saveFile(`CMS-AI-questions-${today()}.txt`, text, "text/plain;charset=utf-8");
}

/* ------------------------------------------------------------ conversation */

function DownloadMenu({ thread }: { thread: ChatMessage[] }) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, [open]);
  const item = "flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left hover:bg-accent";
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
      >
        <Download aria-hidden="true" className="size-3.5" />
        Download
        <ChevronDown aria-hidden="true" className="size-3" />
      </button>
      {open ? (
        <div className="absolute right-0 top-full z-20 mt-1 w-72 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-lg">
          <button type="button" className={item} onClick={() => { downloadConversation(thread); setOpen(false); }}>
            <FileText aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
            <span><span className="block text-[13px] font-medium">Questions and answers</span><span className="block text-[11.5px] text-muted-foreground">A page that opens in any browser. Print it to save as PDF.</span></span>
          </button>
          <button type="button" className={item} onClick={() => { downloadQuestions(thread); setOpen(false); }}>
            <ListChecks aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />
            <span><span className="block text-[13px] font-medium">Questions only</span><span className="block text-[11.5px] text-muted-foreground">A simple list to reuse later or share with the team.</span></span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * The CMS AI conversation: saved thread, suggestions, download and clear options, and the
 * question box. Used on the AI Insights page and in the corner panel on every tab.
 */
export function CmsAiConversation({ query, scope, compact = false, fill = false }: { query: string; scope?: string; compact?: boolean; fill?: boolean }) {
  const { thread, asking, load, ask, clear } = useChatStore();
  const [question, setQuestion] = React.useState("");
  const [confirmClear, setConfirmClear] = React.useState(false);
  const threadRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => { load(); }, [load]);
  React.useEffect(() => {
    const box = threadRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [thread, asking]);
  React.useEffect(() => {
    if (!confirmClear) return;
    const timer = window.setTimeout(() => setConfirmClear(false), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmClear]);

  const submit = (text: string) => {
    if (!text.trim() || asking) return;
    setQuestion("");
    void ask(text, query, scope);
  };
  const asked = thread.filter((m) => m.role === "user").length;

  return (
    <div className={cn("flex flex-col gap-3", fill && "h-full min-h-0")}>
      {thread.length ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11.5px] text-muted-foreground">{asked} question{asked === 1 ? "" : "s"} · saved in this browser</p>
          <div className="flex items-center gap-2">
            <DownloadMenu thread={thread} />
            <button
              type="button"
              onClick={() => {
                if (!confirmClear) { setConfirmClear(true); return; }
                clear();
                setConfirmClear(false);
              }}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors",
                confirmClear ? "border-destructive/50 bg-destructive/10 text-destructive" : "border-border text-muted-foreground hover:bg-accent hover:text-accent-foreground",
              )}
            >
              <Trash2 aria-hidden="true" className="size-3.5" />
              {confirmClear ? "Click again to clear" : "Clear"}
            </button>
          </div>
        </div>
      ) : null}

      <div ref={threadRef} className={cn("space-y-3 overflow-y-auto", fill ? "min-h-0 flex-1 pr-1" : "max-h-[36rem]")}>
        {thread.length === 0 ? (
          <div className="space-y-2.5">
            <p className="text-[13px] text-muted-foreground">Try one of these, or type your own question:</p>
            <div className="flex flex-wrap gap-2">
              {SUGGESTED.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => submit(suggestion)}
                  className="rounded-full border border-border px-3 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        ) : (
          thread.map((message, index) => (
            <div
              key={index}
              className={cn(
                "rounded-xl text-sm leading-relaxed",
                message.role === "user"
                  ? "ml-auto max-w-[85%] bg-primary px-4 py-2.5 text-primary-foreground"
                  : cn("border border-border bg-card text-foreground shadow-sm", compact ? "px-3.5 py-3" : "max-w-[94%] px-5 py-4"),
              )}
            >
              {message.role === "assistant" ? <ChatAnswer text={message.text} compact={compact} /> : <p className="whitespace-pre-wrap">{message.text}</p>}
              {message.role === "user" && askedAtLabel(message.askedAt) ? (
                <p className="mt-1 text-right text-[10.5px] text-primary-foreground/70">{askedAtLabel(message.askedAt)}</p>
              ) : null}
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
            CMS AI is working on it…
          </div>
        ) : null}
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit(question);
        }}
        className="flex items-center gap-2"
      >
        <input
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="Ask CMS AI about CSR spending…"
          aria-label="Ask CMS AI a question about the data"
          className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-card px-3 text-sm shadow-sm outline-none focus:ring-2 focus:ring-ring"
        />
        <Button type="submit" size="sm" disabled={asking || !question.trim()}>
          <Send className="size-4" />
          Ask
        </Button>
      </form>
    </div>
  );
}
