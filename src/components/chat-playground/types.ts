import type { ChatHistoryMessage } from "@/features/chat/types";

export type ChatMessage = ChatHistoryMessage & {
  id: string;
  keyName?: string;
  model?: string;
};

export const STORAGE_KEY_ID = "chat:selected-key-id";
export const STORAGE_MODEL = "chat:selected-model";
