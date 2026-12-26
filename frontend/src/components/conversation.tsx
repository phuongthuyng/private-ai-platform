"use client";

import { useSearchParams } from "next/navigation";
import { type ReactNode, useCallback, useState } from "react";
import type { Assistant } from "@/lib/types";
import { useApp } from "./app-context";
import { Chat } from "./chat";

/** The chat of a page whose address holds the conversation: `path?c=1`. */
export function Conversation({
  path,
  assistant,
  aside,
  onTicket,
}: {
  path: string;
  /** Who answers a new conversation. A saved one keeps its own assistant. */
  assistant: Assistant | null;
  aside?: ReactNode;
  onTicket?: () => void;
}) {
  const { reloadConversations } = useApp();
  const address = Number(useSearchParams().get("c")) || null;
  const [open, setOpen] = useState({ key: 0, id: address, address, assistant });

  // A new conversation gets its address after the first answer. That must not
  // restart the page; following a link to another conversation must.
  if (address !== open.address || (address === null && assistant !== open.assistant)) {
    setOpen(
      address !== null && address === open.id
        ? { ...open, address }
        : { key: open.key + 1, id: address, address, assistant },
    );
  }

  const saved = useCallback(
    (id: number | null) => {
      reloadConversations();
      if (id === null) return;
      setOpen((current) => (current.id === id ? current : { ...current, id }));
      window.history.replaceState(null, "", `${path}?c=${id}`);
    },
    [reloadConversations, path],
  );

  return (
    <Chat
      key={open.key}
      initialId={open.id}
      assistant={open.assistant}
      onSaved={saved}
      aside={aside}
      onTicket={onTicket}
    />
  );
}
