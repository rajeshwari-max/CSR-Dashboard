"use client";

import * as React from "react";
import { Info } from "lucide-react";

/**
 * A running notice band: a fixed label on the left and a message that scrolls
 * across. Hovering (or focusing) pauses it so it can be read at leisure, and
 * visitors who prefer reduced motion get the same text, wrapped and still.
 */
export function NoticeTicker({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="notice-ticker" role="note" aria-label={label} tabIndex={0}>
      <span className="notice-ticker-label">
        <Info width={14} height={14} />
        {label}
      </span>
      <div className="notice-ticker-viewport">
        {/* Two copies back to back make the loop seamless; the second is hidden from screen readers. */}
        <div className="notice-ticker-track">
          <span className="notice-ticker-item">{children}</span>
          <span className="notice-ticker-item" aria-hidden>
            {children}
          </span>
        </div>
      </div>
    </div>
  );
}
