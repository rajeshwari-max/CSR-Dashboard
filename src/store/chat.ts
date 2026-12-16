"use client";

import { create } from "zustand";

import { postJson } from "@/lib/api";
import type { ChatResponse } from "@/types";

/** One message in the CMS AI conversation. */
export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  source?: "deterministic" | "llm";
  model?: string | null;
  cached?: boolean;
  limited?: boolean;
  /** When the question was asked (ISO time), shown so saved conversations can be revisited. */
  askedAt?: string;
  /** The filters in force when the question was asked, in plain words. */
  scope?: string;
}

/** The conversation is kept in this browser so a refresh does not lose it. */
const CHAT_STORAGE_KEY = "csr-dashboard:chat-history:v1";
const CHAT_HISTORY_LIMIT = 200;

function loadChatHistory(): ChatMessage[] {
  try {
    const saved = JSON.parse(window.localStorage.getItem(CHAT_STORAGE_KEY) ?? "[]");
    return Array.isArray(saved)
      ? saved.filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.text === "string")
      : [];
  } catch {
    return [];
  }
}

function saveChatHistory(thread: ChatMessage[]) {
  try {
    if (thread.length) window.localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(thread.slice(-CHAT_HISTORY_LIMIT)));
    else window.localStorage.removeItem(CHAT_STORAGE_KEY);
  } catch {
    // Storage can be full or blocked (private browsing); the chat still works for this visit.
  }
}

interface ChatState {
  thread: ChatMessage[];
  asking: boolean;
  loaded: boolean;
  /** Read the saved conversation once, after the page has loaded in the browser. */
  load: () => void;
  ask: (text: string, query: string, scope?: string) => Promise<void>;
  clear: () => void;
}

/** One shared conversation for the AI Insights page and the CMS AI panel on every tab. */
export const useChatStore = create<ChatState>((set, get) => {
  const update = (next: ChatMessage[]) => {
    set({ thread: next });
    saveChatHistory(next);
  };
  return {
    thread: [],
    asking: false,
    loaded: false,
    load: () => {
      if (get().loaded) return;
      set({ thread: loadChatHistory(), loaded: true });
      // Keep two open tabs of the dashboard in step.
      try {
        window.addEventListener("storage", (event) => {
          if (event.key === CHAT_STORAGE_KEY) set({ thread: loadChatHistory() });
        });
      } catch {
        /* no window events */
      }
    },
    ask: async (text, query, scope) => {
      const trimmed = text.trim();
      if (!trimmed || get().asking) return;
      update([...get().thread, { role: "user", text: trimmed, askedAt: new Date().toISOString(), scope }]);
      set({ asking: true });
      try {
        const response = await postJson<ChatResponse>("/api/chat", { question: trimmed, query });
        update([
          ...get().thread,
          { role: "assistant", text: response.answer, source: response.source, model: response.model, cached: response.cached, limited: response.limited },
        ]);
      } catch {
        update([...get().thread, { role: "assistant", text: "The request failed. Please try again in a moment." }]);
      } finally {
        set({ asking: false });
      }
    },
    clear: () => update([]),
  };
});
