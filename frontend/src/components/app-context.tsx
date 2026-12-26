"use client";

import { createContext, useContext } from "react";
import type { Conversation, Me } from "@/lib/types";

export interface AppState {
  me: Me;
  reloadMe: () => void;
  conversations: Conversation[];
  reloadConversations: () => void;
  openMenu: () => void;
  openSearch: () => void;
}

export const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const state = useContext(AppContext);
  if (!state) throw new Error("useApp needs AppShell");
  return state;
}
