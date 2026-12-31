import { prisma } from "@/lib/prisma";
import { composerModels } from "@/features/key-providers/models";
import { withChatKey } from "./service/key-limits";
import { requestImage } from "./service/image-request";
import { imageTypes } from "./image-message";
import { automaticImageTarget } from "./image-routing";
import { previousGeneratedImage } from "./service/image-tool-attachment";
import {
  imageToolDefinition,
  imageToolInstructions,
  imageToolUnsupported,
  parseTextImageToolCall,
  readImageToolCall,
  type ImageToolCall,
} from "./service/image-tool";
import { parseCatalog, ProviderError } from "@/features/key-providers/input";
import { readProviderKeys, readProviderModels } from "@/features/key-providers/service";
import { requestChatProvider } from "./service/provider-request";
import {
  extractAnthropicText,
  extractOpenAiText,
} from "@/lib/provider-response-parser";
import {
  buildOpenAiRequestBody,
  buildRelativePaths,
  resolveOpenAiRequestTargets,
  type OpenAiChatMessage,
} from "@/lib/openai-compatible";
import type {
  ChatAttachmentInput,
  ChatCompletionResult,
  ChatHistoryMessage,
  ChatKeyOption,
  ChatMessageInput,
  ChatSessionDetail,
  ChatSessionListItem,
} from "@/features/chat/types";
import {
  joinBaseUrl,
  normalizeChatMessages,
  isImageMimeType,
  isPdfMimeType,
  isTextLikeAttachment,
  attachmentToDataUrl,
  decodeAttachmentText,
  buildStoredUserContent,
  formatAttachmentSummary,
} from "./service/utils";

function buildAnthropicMessages(
  messages: ChatMessageInput[],
  attachments: ChatAttachmentInput[],
) {
  if (attachments.length === 0) {
    return messages;
  }

  const lastIndex = messages.length - 1;
  const lastMessage = messages[lastIndex];

  if (!lastMessage || lastMessage.role !== "user") {
    return messages;
  }

  const contentBlocks: Array<
    | { type: "text"; text: string }
    | {
        type: "image";
        source: {
          type: "base64";
          media_type: string;
          data: string;
        };
      }
    | {
        type: "document";
        source: {
          type: "base64";
          media_type: string;
          data: string;
        };
      }
  > = [];

  if (lastMessage.content.trim()) {
    contentBlocks.push({ type: "text", text: lastMessage.content.trim() });
  }

  for (const attachment of attachments) {
    if (isImageMimeType(attachment.mimeType)) {
      contentBlocks.push({
        type: "image",
        source: {
          type: "base64",
          media_type: attachment.mimeType,
          data: attachment.data,
        },
      });
      continue;
    }

    if (isPdfMimeType(attachment.mimeType)) {
      contentBlocks.push({
        type: "document",
        source: {
          type: "base64",
          media_type: attachment.mimeType,
          data: attachment.data,
        },
      });
      continue;
    }

    if (isTextLikeAttachment(attachment)) {
      contentBlocks.push({
        type: "text",
        text: `文件：${attachment.name}\n\n${decodeAttachmentText(attachment)}`,
      });
      continue;
    }

    throw new ProviderError(`当前模型暂不支持文件类型：${attachment.name}`);
  }

  if (contentBlocks.length === 0) {
    return messages;
  }

  return messages.map((message, index) =>
    index === lastIndex
      ? {
          role: message.role,
          content: contentBlocks,
        }
      : message,
  );
}

function buildOpenAiMessages(
  messages: ChatMessageInput[],
  attachments: ChatAttachmentInput[],
): OpenAiChatMessage[] {
  if (attachments.length === 0) {
    return messages;
  }

  const lastIndex = messages.length - 1;
  const lastMessage = messages[lastIndex];

  if (!lastMessage || lastMessage.role !== "user") {
    return messages;
  }

  const contentParts: Array<
    | { type: "text"; text: string }
    | { type: "image_url"; image_url: { url: string } }
    | { type: "file"; file: { filename: string; file_data: string } }
  > = [];

  if (lastMessage.content.trim()) {
    contentParts.push({ type: "text", text: lastMessage.content.trim() });
  }

  for (const attachment of attachments) {
    if (isImageMimeType(attachment.mimeType)) {
      contentParts.push({
        type: "image_url",
        image_url: {
          url: attachmentToDataUrl(attachment),
        },
      });
      continue;
    }

    contentParts.push({
      type: "file",
      file: {
        filename: attachment.name,
        file_data: attachmentToDataUrl(attachment),
      },
    });
  }

  if (contentParts.length === 0) {
    return messages;
  }

  return messages.map((message, index) =>
    index === lastIndex
      ? {
          role: message.role,
          content: contentParts,
        }
      : message,
  );
}

function extractErrorMessage(payload: unknown) {
  if (!payload || typeof payload !== "object") {
    return null;
  }

  if ("error" in payload && payload.error && typeof payload.error === "object") {
    const error = payload.error as { message?: unknown };
    if (typeof error.message === "string") return error.message;
  }

  if ("message" in payload && typeof payload.message === "string") {
    return payload.message;
  }

  return null;
}

type ProviderResponseFormat = "json" | "event-stream" | "text" | "empty";

type ParsedProviderResponse = {
  payload: unknown;
  rawText: string;
  contentType: string | null;
  format: ProviderResponseFormat;
};

async function parseProviderResponse(response: Response, secret: string): Promise<ParsedProviderResponse> {
  const contentType = response.headers.get("content-type");
  const rawText = (await response.text().catch(() => "")).replaceAll(secret, "••••••••").trim();

  if (!rawText) {
    return {
      payload: null,
      rawText: "",
      contentType,
      format: "empty",
    };
  }

  try {
    return {
      payload: JSON.parse(rawText) as unknown,
      rawText,
      contentType,
      format: "json",
    };
  } catch {
    if (contentType?.includes("text/event-stream") || /^data:/m.test(rawText)) {
      return {
        payload: null,
        rawText,
        contentType,
        format: "event-stream",
      };
    }

    return {
      payload: null,
      rawText,
      contentType,
      format: "text",
    };
  }
}

function extractTextFromEventStreamChunk(chunk: string, protocol: "anthropic" | "openai") {
  const trimmed = chunk.trim();

  if (!trimmed || trimmed === "[DONE]") {
    return "";
  }

  try {
    const payload = JSON.parse(trimmed) as unknown;
    return protocol === "anthropic"
      ? extractAnthropicText(payload)
      : extractOpenAiText(payload);
  } catch {
    return "";
  }
}

function extractTextFromEventStream(rawText: string, protocol: "anthropic" | "openai") {
  return rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("data:"))
    .map((line) => extractTextFromEventStreamChunk(line.slice("data:".length), protocol))
    .filter(Boolean)
    .join("")
    .trim();
}

function extractProviderContent(
  response: ParsedProviderResponse,
  protocol: "anthropic" | "openai",
) {
  if (response.format === "json") {
    return protocol === "anthropic"
      ? extractAnthropicText(response.payload)
      : extractOpenAiText(response.payload);
  }

  if (response.format === "event-stream") {
    return extractTextFromEventStream(response.rawText, protocol);
  }

  if (response.format === "text" && response.contentType?.startsWith("text/plain")) {
    return response.rawText;
  }

  return "";
}

function buildEmptyProviderResponseMessage(
  response: ParsedProviderResponse,
  protocol: "anthropic" | "openai",
) {
  const providerLabel = protocol === "anthropic" ? "Claude" : "Codex";

  if (response.format === "empty") {
    return `${providerLabel} 接口返回了空响应体，请检查供应商的接口地址和协议。`;
  }

  if (response.format === "event-stream") {
    return `${providerLabel} 接口返回了流式响应，但未解析出文本内容，请检查供应商的接口地址和协议。`;
  }

  if (response.format === "text") {
    return response.contentType?.startsWith("text/plain")
      ? `${providerLabel} 接口返回了纯文本响应，但内容为空，请检查供应商的接口地址和协议。`
      : `${providerLabel} 接口返回格式无法识别（${response.contentType ?? "unknown"}），请检查供应商的接口地址和协议。`;
  }

  return `${providerLabel} 接口返回成功，但未解析出文本内容，请检查供应商的接口地址和协议。`;
}

function buildProviderRequestErrorMessage(response: ParsedProviderResponse, status: number) {
  const message = extractErrorMessage(response.payload)?.trim();
  return message ? message.slice(0, 600) : `聊天请求失败（HTTP ${status}）`;
}

export async function listChatKeyOptions(ownerId: string): Promise<ChatKeyOption[]> {
  const providers = await prisma.keyProvider.findMany({
    where: { ownerId, deletedAt: null, enabled: true },
    select: { id: true, name: true, models: true, modelCatalog: true, protocol: true },
    orderBy: { name: "asc" },
  });
  return providers.flatMap((provider): ChatKeyOption[] => {
    const options = composerModels(readProviderModels(provider.models), parseCatalog(provider.modelCatalog), provider.protocol);
    const [defaultModel] = options.models;
    if (!defaultModel) return [];

    return [{
      id: provider.id,
      name: provider.name,
      ...options,
      defaultModel,
      supportsImageTool: provider.protocol === "responses",
    }];
  });
}

export async function createChatCompletion(input: {
  ownerId: string;
  keyId: string;
  model: string;
  messages: ChatMessageInput[];
  attachments?: ChatAttachmentInput[];
  imageTool?: boolean;
  autoImage?: boolean;
  sessionId?: string | null;
  signal?: AbortSignal;
}): Promise<ChatCompletionResult> {
  const key = await prisma.keyProvider.findUnique({
    where: { id: input.keyId, ownerId: input.ownerId, deletedAt: null },
    select: {
      id: true, enabled: true, protocol: true, name: true, baseUrl: true, credentials: true, models: true, modelCatalog: true,
    },
  });
  if (!key) throw new ProviderError("未找到对应的供应商。");
  if (!key.enabled) throw new ProviderError("当前供应商已停用。");

  const attachments = input.attachments ?? [];
  const last = input.messages.at(-1);
  const messages = normalizeChatMessages(input.messages);
  if (attachments.length && last?.role === "user" && !last.content.trim()) {
    if (messages.length === 20) messages.shift();
    messages.push({ role: "user", content: "" });
  }

  if (messages.length === 0) {
    throw new ProviderError("至少需要一条有效消息。");
  }

  const allowed = composerModels(readProviderModels(key.models), parseCatalog(key.modelCatalog), key.protocol);

  if (!allowed.models.includes(input.model)) {
    throw new ProviderError("当前模型不属于所选 key 的可用模型。");
  }

  const imageModel = allowed.imageModels.includes(input.model);
  if (input.imageTool && (key.protocol !== "responses" || imageModel)) {
    throw new ProviderError("当前模型不支持通过 Responses 调用生图工具。");
  }

  const imageAttachments = attachments.filter((file) => imageTypes.includes(file.mimeType));
  const allowTool = Boolean(input.autoImage && !imageModel && !input.imageTool);
  const completion = await withChatKey<ChatCompletionResult | ImageToolCall>(key.id, readProviderKeys(key.credentials), async (credential, recordUsage) => {
    if (imageModel || input.imageTool) {
      const content = await requestImage({
        baseUrl: key.baseUrl, secret: credential.secret, model: input.model,
        prompt: last?.role === "user" ? last.content.trim() : "",
        editOnly: allowed.editModels.includes(input.model), attachments,
        useResponsesTool: input.imageTool, signal: input.signal, recordUsage,
      });
      return { content, model: input.model, keyName: key.name };
    }

    const timeoutSignal = AbortSignal.timeout(30000);
    const requestSignal = input.signal
      ? AbortSignal.any([input.signal, timeoutSignal])
      : timeoutSignal;
    if (key.protocol === "anthropic") {
      const requestMessages = buildAnthropicMessages(messages, attachments);

      const paths = buildRelativePaths(key.baseUrl, "messages");
      const send = (path: string, textTool = false) => requestChatProvider(joinBaseUrl(key.baseUrl, path), {
        headers: {
          "anthropic-version": "2023-06-01",
          "content-type": "application/json",
          "x-api-key": credential.secret,
        },
        body: JSON.stringify({
          model: input.model,
          max_tokens: 2048,
          messages: requestMessages,
          ...(allowTool ? { system: imageToolInstructions(imageAttachments.length, textTool) } : {}),
          ...(allowTool && !textTool ? { tools: [imageToolDefinition("anthropic")] } : {}),
        }),
        signal: requestSignal,
      });
      let path = paths[0];
      let response = await send(path);
      if (paths[1] && [404, 405].includes(response.status)) {
        path = paths[1];
        response = await send(path);
      }

      let providerResponse = await parseProviderResponse(response, credential.secret);
      const useTextTool = allowTool && imageToolUnsupported(response.status, providerResponse.rawText);
      if (useTextTool) {
        response = await send(path, true);
        providerResponse = await parseProviderResponse(response, credential.secret);
      }

      if (!response.ok) {
        throw new ProviderError(buildProviderRequestErrorMessage(providerResponse, response.status));
      }

      recordUsage(providerResponse.payload);
      const content = extractProviderContent(providerResponse, "anthropic");
      if (allowTool) {
        const call = useTextTool ? parseTextImageToolCall(content) : readImageToolCall(
          providerResponse.payload, "anthropic",
          providerResponse.format === "event-stream" ? providerResponse.rawText : undefined,
        );
        if (call) return call;
      }

      if (!content) {
        throw new ProviderError(buildEmptyProviderResponseMessage(providerResponse, "anthropic"));
      }

      return {
        content,
        model: input.model,
        keyName: key.name,
      };
    }

    const requestMessages = buildOpenAiMessages(messages, attachments);
    const requestTargets = resolveOpenAiRequestTargets(key.baseUrl, key.protocol === "responses" ? "responses" : "openai");
    let lastErrorMessage = "聊天请求失败，请稍后再试。";

    for (const target of requestTargets) {
      const send = (textTool = false) => {
        const instructions = allowTool ? imageToolInstructions(imageAttachments.length, textTool) : undefined;
        const messages = instructions && target.mode === "chat_completions"
          ? [{ role: "system" as const, content: instructions }, ...requestMessages]
          : requestMessages;
        return requestChatProvider(target.url, {
          headers: {
            authorization: `Bearer ${credential.secret}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            ...buildOpenAiRequestBody({ target, model: input.model, messages }),
            ...(instructions && target.mode === "responses" ? { instructions } : {}),
            ...(allowTool && !textTool ? { tools: [imageToolDefinition(target.mode)] } : {}),
          }),
          signal: requestSignal,
        });
      };

      let response = await send();
      let providerResponse = await parseProviderResponse(response, credential.secret);
      const useTextTool = allowTool && imageToolUnsupported(response.status, providerResponse.rawText);
      if (useTextTool) {
        response = await send(true);
        providerResponse = await parseProviderResponse(response, credential.secret);
      }
      const isHtmlResponse = providerResponse.contentType?.includes("text/html");
      if (!response.ok) {
        lastErrorMessage = buildProviderRequestErrorMessage(providerResponse, response.status);
        if ([404, 405].includes(response.status)) continue;
        break;
      }
      recordUsage(providerResponse.payload);
      const content = isHtmlResponse
        ? ""
        : extractProviderContent(providerResponse, "openai");
      if (allowTool) {
        const call = useTextTool ? parseTextImageToolCall(content) : readImageToolCall(
          providerResponse.payload, target.mode,
          providerResponse.format === "event-stream" ? providerResponse.rawText : undefined,
        );
        if (call) return call;
      }
      if (!content) {
        lastErrorMessage = buildEmptyProviderResponseMessage(
          providerResponse,
          "openai",
        );
        continue;
      }
      return {
        content,
        model: input.model,
        keyName: key.name,
      };
    }

    throw new ProviderError(lastErrorMessage);
  });
  if ("content" in completion) return completion;

  // The chat request has released its key reservation so a tool can reuse that key.
  input.signal?.throwIfAborted();
  const referenceImages = completion.source === "previous_image"
    ? [await previousGeneratedImage(input.sessionId, input.ownerId)]
    : completion.source === "attachments" ? imageAttachments : [];
  if (completion.source === "attachments" && !referenceImages.length) {
    throw new ProviderError("请上传要编辑或合成的原图。");
  }

  const keys = await listChatKeyOptions(input.ownerId);
  const current = keys.find((option) => option.id === key.id);
  const target = current && automaticImageTarget(keys, current, input.model, referenceImages.length);
  if (!target) {
    throw new ProviderError("当前没有可用的图像模型。请在 Key 管理中启用兼容的模型。");
  }
  return createChatCompletion({
    ownerId: input.ownerId,
    keyId: target.key.id,
    model: target.model,
    messages: [{ role: "user", content: completion.prompt }],
    attachments: referenceImages,
    imageTool: target.imageTool,
    signal: input.signal,
  });
}

export function describeChatAttachmentsForStorage(attachments: ChatAttachmentInput[]) {
  return formatAttachmentSummary(attachments);
}

export function buildStoredChatUserMessage(
  content: string,
  attachments: ChatAttachmentInput[],
) {
  return buildStoredUserContent(content, attachments);
}

export async function listChatSessions(userId: string): Promise<ChatSessionListItem[]> {
  const sessions = await prisma.chatSession.findMany({
    where: { userId },
    orderBy: { updatedAt: "desc" },
    select: {
      id: true,
      title: true,
      keyId: true,
      model: true,
      updatedAt: true,
    },
  });

  return sessions.map((s) => ({
    id: s.id,
    title: s.title,
    keyId: s.keyId,
    model: s.model,
    updatedAt: s.updatedAt.toISOString(),
  }));
}

export async function getChatSession(id: string, userId: string): Promise<ChatSessionDetail | null> {
  const session = await prisma.chatSession.findUnique({
    where: { id, userId },
    include: {
      messages: {
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        select: { id: true, role: true, content: true },
      },
    },
  });

  if (!session) {
    return null;
  }

  return {
    id: session.id,
    title: session.title,
    keyId: session.keyId,
    model: session.model,
    updatedAt: session.updatedAt.toISOString(),
    messages: session.messages.map((m) => ({
      id: m.id,
      role: m.role as ChatHistoryMessage["role"],
      content: m.content,
    })),
  };
}

export async function createChatSession(input: {
  title: string;
  keyId: string | null;
  model: string | null;
  userId: string;
}): Promise<ChatSessionListItem> {
  const session = await prisma.chatSession.create({
    data: {
      title: input.title,
      keyId: input.keyId,
      model: input.model,
      userId: input.userId,
    },
  });

  return {
    id: session.id,
    title: session.title,
    keyId: session.keyId,
    model: session.model,
    updatedAt: session.updatedAt.toISOString(),
  };
}

export async function renameChatSession(id: string, userId: string, title: string): Promise<void> {
  await prisma.chatSession.update({ where: { id, userId }, data: { title } });
}

export async function updateChatSessionModel(
  id: string,
  userId: string,
  keyId: string,
  model: string,
): Promise<void> {
  const provider = await prisma.keyProvider.findUnique({
    where: { id: keyId, ownerId: userId, deletedAt: null, enabled: true },
    select: { models: true, modelCatalog: true, protocol: true },
  });
  if (!provider) throw new ProviderError("供应商不可用，请重新选择。", 400);

  const options = composerModels(readProviderModels(provider.models), parseCatalog(provider.modelCatalog), provider.protocol);
  if (!options.models.includes(model)) throw new ProviderError("所选模型不可用，请重新选择。", 400);

  const { count } = await prisma.chatSession.updateMany({ where: { id, userId }, data: { keyId, model } });
  if (!count) throw new ProviderError("会话不存在。", 404);
}

export async function deleteChatSession(id: string, userId: string): Promise<void> {
  await prisma.chatSession.delete({ where: { id, userId } });
}

export async function appendChatMessage(
  sessionId: string,
  userId: string,
  message: ChatHistoryMessage,
  retryIndex?: number,
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.chatSession.update({
      where: { id: sessionId, userId },
      data: { updatedAt: new Date() },
    });

    // A retry moves the original question to the end and replaces its error.
    if (retryIndex !== undefined && message.role === "user") {
      const [original, next] = await tx.chatMessage.findMany({
        where: { sessionId },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        skip: retryIndex,
        take: 2,
        select: { id: true, role: true, content: true },
      });
      if (original?.role === "user" && original.content === message.content && next?.role !== "assistant") {
        const ids = next?.role === "error" ? [original.id, next.id] : [original.id];
        await tx.chatMessage.deleteMany({ where: { sessionId, id: { in: ids } } });
      }
    }

    await tx.chatMessage.create({ data: { sessionId, ...message } });
  });
}

export async function replaceChatMessages(
  sessionId: string,
  userId: string,
  messages: ChatHistoryMessage[],
): Promise<void> {
  await prisma.chatSession.findUniqueOrThrow({ where: { id: sessionId, userId }, select: { id: true } });

  await prisma.$transaction([
    prisma.chatMessage.deleteMany({ where: { sessionId } }),
    prisma.chatMessage.createMany({
      data: messages.map((message) => ({
        sessionId,
        role: message.role,
        content: message.content,
      })),
    }),
    prisma.chatSession.update({
      where: { id: sessionId, userId },
      data: { updatedAt: new Date() },
    }),
  ]);
}
