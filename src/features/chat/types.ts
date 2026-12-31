export type ChatMessageInput = {
  role: "user" | "assistant";
  content: string;
};

export type ChatHistoryMessage = ChatMessageInput | {
  role: "error";
  content: string;
};

export type ChatAttachmentInput = {
  name: string;
  mimeType: string;
  data: string;
  size: number;
};

export type ChatKeyOption = {
  id: string;
  name: string;
  models: string[];
  visionModels: string[];
  imageModels: string[];
  editModels: string[];
  defaultModel: string;
  supportsImageTool?: boolean;
};

export type ChatCompletionResult = {
  content: string;
  model: string;
  keyName: string;
};

export type ChatSessionListItem = {
  id: string;
  title: string;
  keyId: string | null;
  model: string | null;
  updatedAt: string;
};

export type ChatSessionDetail = {
  id: string;
  title: string;
  keyId: string | null;
  model: string | null;
  updatedAt: string;
  messages: Array<ChatHistoryMessage & { id: string }>;
};
