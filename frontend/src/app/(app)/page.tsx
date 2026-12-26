"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";
import { useApp } from "@/components/app-context";
import { Chat } from "@/components/chat";

export default function ChatPage() {
  const { reloadConversations } = useApp();
  const address = Number(useSearchParams().get("c")) || null;
  const [open, setOpen] = useState({ key: 0, id: address, address });

  // A new conversation gets its address after the first answer. That must not
  // restart the page; following a link to another conversation must.
  if (address !== open.address) {
    setOpen(
      address === open.id
        ? { ...open, address }
        : { key: open.key + 1, id: address, address },
    );
  }

  const saved = useCallback(
    (id: number | null) => {
      reloadConversations();
      if (id === null) return;
      setOpen((current) => (current.id === id ? current : { ...current, id }));
      window.history.replaceState(null, "", `/?c=${id}`);
    },
    [reloadConversations],
  );

  return <Chat key={open.key} initialId={open.id} onSaved={saved} />;
}
