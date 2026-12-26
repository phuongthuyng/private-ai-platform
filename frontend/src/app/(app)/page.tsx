"use client";

import { useSearchParams } from "next/navigation";
import { Conversation } from "@/components/conversation";

export default function ChatPage() {
  const assistant = useSearchParams().get("a") === "hr" ? "hr" : null;
  return <Conversation path="/" assistant={assistant} />;
}
