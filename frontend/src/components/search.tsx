"use client";

import { FileText, MessageSquare } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useApi } from "@/lib/api";
import { matches } from "@/lib/format";
import type { Doc } from "@/lib/types";
import { useApp } from "./app-context";
import { Dialog } from "./ui";

const SHOWN = 6;

export function SearchDialog({ onClose }: { onClose: () => void }) {
  const { conversations } = useApp();
  const { data: documents = [] } = useApi<Doc[]>("/api/documents");
  const [query, setQuery] = useState("");
  const groups = [
    {
      name: "Hội thoại",
      icon: MessageSquare,
      items: conversations.map((c) => ({ id: c.id, text: c.title, href: `/?c=${c.id}` })),
    },
    {
      name: "Tài liệu",
      icon: FileText,
      items: documents.map((d) => ({
        id: d.id,
        text: d.name,
        href: `/documents/view?id=${d.id}`,
      })),
    },
  ].map((g) => ({ ...g, items: g.items.filter((i) => matches(i.text, query)).slice(0, SHOWN) }));

  return (
    <Dialog title="Tìm kiếm" onClose={onClose} className="mt-24! max-w-xl">
      <input
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        aria-label="Tên hội thoại hoặc tài liệu"
        placeholder="Tên hội thoại hoặc tài liệu"
        className="w-full rounded-md border border-strong px-3 py-2 placeholder:text-tertiary"
      />
      <div className="mt-4 max-h-96 space-y-4 overflow-y-auto">
        {groups.every((g) => !g.items.length) && (
          <p className="py-6 text-center text-tertiary">Không có kết quả.</p>
        )}
        {groups.map(
          ({ name, icon: Icon, items }) =>
            items.length > 0 && (
              <div key={name}>
                <p className="px-2 pb-1 text-xs font-medium text-tertiary">{name}</p>
                {items.map((item) => (
                  <Link
                    key={item.id}
                    href={item.href}
                    onClick={onClose}
                    className="flex items-center gap-2.5 rounded-md px-2 py-2 hover:bg-canvas"
                  >
                    <Icon size={16} aria-hidden className="shrink-0 text-tertiary" />
                    <span className="truncate">{item.text}</span>
                  </Link>
                ))}
              </div>
            ),
        )}
      </div>
    </Dialog>
  );
}
