import type { Metadata } from "next";

import { ChatContainer } from "@/components/chat-container";
import { DashboardPageHeader } from "@/components/dashboard-page-header";
import { getChatSession, listChatKeyOptions } from "@/features/chat/service";
import { requireSession } from "@/lib/auth/require-session";

export const metadata: Metadata = {
  title: "聊天",
  description: "使用供应商和模型发起聊天",
};

export default async function DashboardChatPage({
  searchParams,
}: {
  searchParams: Promise<{ session?: string }>;
}) {
  const [session, { session: sessionId }] = await Promise.all([
    requireSession(),
    searchParams,
  ]);
  const [chatKeys, initialSession] = await Promise.all([
    listChatKeyOptions(session.user.id),
    sessionId ? getChatSession(sessionId, session.user.id) : Promise.resolve(null),
  ]);

  return (
    <div className="flex h-dvh min-h-0 flex-col overflow-hidden">
      <DashboardPageHeader
        title="聊天"
        description="使用已启用的供应商与模型发起对话。"
      />
      <div className="min-h-0 flex-1 overflow-hidden">
        <ChatContainer
          keys={chatKeys}
          initialSession={initialSession}
          initialSessionId={sessionId ?? null}
        />
      </div>
    </div>
  );
}
