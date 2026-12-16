"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useShallow } from "zustand/react/shallow";
import { Maximize2, Sparkles, X } from "lucide-react";

import { CmsAiConversation } from "@/components/chat/cms-ai-chat";
import { describeFilters, filtersToParams } from "@/lib/query";
import { cn } from "@/lib/utils";
import { selectFilters, useFilterStore } from "@/store/filters";

/**
 * CMS AI on every tab: a button in the bottom-right corner that opens the
 * conversation in a side panel. It shares its saved conversation with the
 * chat on the AI-powered Insights page and uses the filters currently applied.
 */
export function CmsAiLauncher() {
  const pathname = usePathname();
  const filters = useFilterStore(useShallow(selectFilters));
  const [open, setOpen] = React.useState(false);
  const query = React.useMemo(() => filtersToParams(filters).toString(), [filters]);
  const scope = describeFilters(filters) || "All companies, FY 2020-21 to FY 2024-25";

  React.useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  // Close the panel when moving to another tab of the dashboard.
  React.useEffect(() => { setOpen(false); }, [pathname]);

  // The AI-powered Insights page already shows the same conversation in full.
  if (pathname === "/ai-insights") return null;

  return (
    <>
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open CMS AI"
          className="fixed bottom-5 right-5 z-[150] inline-flex items-center gap-2 rounded-full bg-primary py-2.5 pl-3.5 pr-4 text-sm font-semibold text-primary-foreground shadow-lg ring-4 ring-primary/15 transition-transform hover:-translate-y-0.5 hover:shadow-xl focus:outline-none focus-visible:ring-primary/40"
        >
          <Sparkles aria-hidden="true" className="size-4" />
          CMS AI
        </button>
      ) : null}

      <aside
        role="dialog"
        aria-label="CMS AI"
        aria-hidden={!open}
        className={cn(
          "fixed bottom-0 right-0 top-0 z-[190] flex w-full flex-col border-l border-border bg-background shadow-2xl transition-transform duration-200 sm:w-[480px]",
          open ? "translate-x-0" : "pointer-events-none translate-x-full",
        )}
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-base font-semibold text-foreground">
              <span className="flex size-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
                <Sparkles aria-hidden="true" className="size-4" />
              </span>
              CMS AI
            </p>
            <p className="mt-1 truncate text-[11.5px] text-muted-foreground" title={scope}>Using your current filters: {scope}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Link
              href={`/ai-insights${query ? `?${query}` : ""}`}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-accent-foreground"
              title="Open CMS AI on the AI-powered Insights page"
            >
              <Maximize2 aria-hidden="true" className="size-3.5" />
              Full page
            </Link>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close CMS AI"
              className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 px-5 py-4">
          {open ? <CmsAiConversation query={query} scope={scope} compact fill /> : null}
        </div>
      </aside>
    </>
  );
}
