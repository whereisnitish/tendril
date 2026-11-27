import type { Metadata } from "next";
import { Suspense } from "react";
import { ChatSkeleton, ChatView } from "@/components/chat/chat-view";

export const metadata: Metadata = { title: "Chat" };

/** Full-height workspace below the 3.5rem top bar: chat on the left, the agent's live browser on the right. */
export default function ChatPage() {
  return (
    <div className="h-[calc(100svh-3.5rem)]">
      <Suspense fallback={<ChatSkeleton />}>
        <ChatView />
      </Suspense>
    </div>
  );
}
