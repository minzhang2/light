"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpIcon,
  CircleAlertIcon,
  ImageIcon,
  MessageCircleIcon,
  PaperclipIcon,
  RefreshCwIcon,
  SquareIcon,
  Trash2Icon,
} from "lucide-react";

import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/toast";
import { imageSizeForPrompt, imageSource, imageTypes, validateImageInput } from "@/features/chat/image-message";
import { automaticImageTarget } from "@/features/chat/image-routing";
import type { ChatKeyOption } from "@/features/chat/types";
import type { ChatState } from "./chat-playground/use-chat-sessions";
import { cn } from "@/lib/utils";
import {
  MessageActionButton,
  MessageActions,
  CopyButton,
  MessageContent,
  FileChip,
} from "./chat-playground/message-components";
import { EmptyKeysState } from "./chat-playground/empty-state";
import { ChatModelMenu } from "./chat-playground/chat-model-menu";
import type { ChatMessage } from "./chat-playground/types";
import { STORAGE_KEY_ID, STORAGE_MODEL } from "./chat-playground/types";
import {
  getMessagesForRequest,
  withoutMessage,
  formatAttachmentNames,
  buildUserMessagePreview,
  getRetryableUserMessageIds,
  makeMessageId,
  findKey,
} from "./chat-playground/utils";
import * as api from "./chat-playground/api";

export function ChatPlayground({
  keys,
  session,
  update,
  onSessionCreated,
  onSessionUpdated,
}: {
  keys: ChatKeyOption[];
  session: ChatState;
  update: (patch: Partial<Omit<ChatState, "localId">>) => void;
  onSessionCreated: (sessionId: string) => void;
  onSessionUpdated: () => void;
}) {
  const {
    sessionId, selectedKeyId, selectedModel, input, pendingFiles,
    messages, request, isDeletingMessage, scrollPosition,
  } = session;
  const isSending = Boolean(request);
  const [deleteTargetMessageId, setDeleteTargetMessageId] = useState<string | null>(null);
  const { toast } = useToast();
  const messagesRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const selectedKey = findKey(keys, selectedKeyId);
  const imageMode = selectedKey?.imageModels.includes(selectedModel);
  const editOnly = selectedKey?.editModels.includes(selectedModel) ?? false;
  const hasImage = pendingFiles.length === 1 && imageTypes.includes(pendingFiles[0].type);
  const autoImage = useMemo(() => {
    if (!selectedKey || imageMode || session.manualModel || (pendingFiles.length && !hasImage)) return null;
    return automaticImageTarget(keys, selectedKey, input, hasImage);
  }, [keys, selectedKey, input, hasImage, pendingFiles.length, imageMode, session.manualModel]);
  const retryableMessageIds = getRetryableUserMessageIds(messages);
  const deleteTargetMessage = deleteTargetMessageId
    ? messages.find((message) => message.id === deleteTargetMessageId) ?? null
    : null;

  useLayoutEffect(() => {
    const container = messagesRef.current;
    if (!container) return;
    container.scrollTop = scrollPosition.current ?? container.scrollHeight;
    scrollPosition.current = null;
  }, [messages, isSending, scrollPosition]);

  useLayoutEffect(() => {
    const container = messagesRef.current;
    return () => {
      if (!container) return;
      const distanceToBottom = container.scrollHeight - container.clientHeight - container.scrollTop;
      scrollPosition.current = distanceToBottom > 2 ? container.scrollTop : null;
    };
  }, [scrollPosition]);

  function selectModel(key: ChatKeyOption, model: string) {
    update({ selectedKeyId: key.id, selectedModel: model, manualModel: true });
    try {
      localStorage.setItem(STORAGE_KEY_ID, key.id);
      localStorage.setItem(STORAGE_MODEL, model);
    } catch {
      // Selection is still available for this session.
    }
  }

  async function submitMessage(retryIndex?: number) {
    if (isSending || isDeletingMessage) {
      return;
    }

    if (!selectedKey) {
      toast({ tone: "error", message: "请先在 Key 管理中添加并启用供应商。" });
      return;
    }

    if (!selectedModel) {
      toast({ tone: "error", message: "请先选择模型。" });
      return;
    }

    const retry = retryIndex === undefined ? null : messages[retryIndex];
    if (retryIndex !== undefined && retry?.role !== "user") {
      return;
    }

    const content = retry?.content ?? input.trim();
    const filesToSend = retry ? [] : pendingFiles;
    const automatic = retry
      ? !session.manualModel && !imageMode && !retry.content.includes("[本次临时附件]")
        ? automaticImageTarget(keys, selectedKey, content, false)
        : null
      : autoImage;
    const targetKey = automatic?.key ?? selectedKey;
    const targetModel = automatic?.model ?? selectedModel;
    const sendingImage = targetKey.imageModels.includes(targetModel);
    if (sendingImage) {
      const issue = retry?.content.includes("[本次临时附件]")
        ? "原图是临时附件，请重新上传并发送编辑要求。"
        : validateImageInput(content, filesToSend.map((file) => file.type), targetKey.editModels.includes(targetModel));
      if (issue) {
        toast({ tone: "error", message: issue });
        return;
      }
    }
    if (!content && filesToSend.length === 0) {
      return;
    }

    const history = retryIndex === undefined ? messages : withoutMessage(messages, retryIndex);
    const nextUserMessage: ChatMessage = retry ?? {
      id: makeMessageId(),
      role: "user",
      content: buildUserMessagePreview(content, filesToSend),
    };
    const requestMessages = [
      ...(sendingImage ? [] : getMessagesForRequest(history)),
      { role: "user" as const, content },
    ];

    const nextMessages = [...history, nextUserMessage];
    const controller = new AbortController();
    update({
      messages: nextMessages,
      request: controller,
      sendingImage,
      ...(retry ? {} : { input: "", pendingFiles: [], manualModel: false }),
    });
    if (!retry && fileInputRef.current) fileInputRef.current.value = "";

    try {
      let activeSessionId = sessionId;
      if (!activeSessionId) {
        activeSessionId = await api.createSession({
          title: (content || formatAttachmentNames(filesToSend)).slice(0, 60).trim() || "新会话",
          keyId: targetKey.id,
          model: targetModel,
        });
        if (controller.signal.aborted) return;
        if (!activeSessionId) throw new Error("创建会话失败，请重试。");
        onSessionCreated(activeSessionId);
      }

      const result = await api.sendChatMessage({
        keyId: targetKey.id,
        model: targetModel,
        messages: requestMessages,
        sessionId: activeSessionId,
        files: filesToSend,
        retryIndex,
        signal: controller.signal,
      });

      if (controller.signal.aborted) {
        return;
      }

      const reply: ChatMessage = {
        id: makeMessageId(),
        role: "assistant",
        content: result.content,
        keyName: result.keyName,
        model: result.model,
      };
      update({ messages: [...nextMessages, reply], request: null, sendingImage: false });
      onSessionUpdated();
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }

      const message = error instanceof TypeError
        ? "网络连接失败，请检查网络后重试。"
        : (error instanceof Error && error.message.trim()) || "聊天请求失败。";
      const failure: ChatMessage = { id: makeMessageId(), role: "error", content: message };
      update({ messages: [...nextMessages, failure], request: null, sendingImage: false });
      onSessionUpdated();
    }
  }

  async function handleDeleteMessage(messageId: string) {
    if (isSending || isDeletingMessage) {
      return;
    }

    const index = messages.findIndex((message) => message.id === messageId);
    if (index === -1) {
      setDeleteTargetMessageId(null);
      return;
    }

    const nextMessages = withoutMessage(messages, index);
    const previousMessages = messages;

    setDeleteTargetMessageId(null);
    update({ isDeletingMessage: true, messages: nextMessages });

    try {
      if (sessionId) await api.updateSessionMessages(sessionId, nextMessages);
    } catch (error) {
      update({ messages: previousMessages });
      toast({
        tone: "error",
        message: error instanceof Error ? error.message : "删除消息失败。",
      });
    } finally {
      update({ isDeletingMessage: false });
    }
  }

  function handleCancelSend() {
    request?.abort();
    update({ request: null });
    onSessionUpdated();
  }

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const fileList = Array.from(event.target.files ?? []);

    if (fileList.length === 0) {
      return;
    }

    const next = [...pendingFiles];
    const seen = new Set(next.map((file) => `${file.name}:${file.size}:${file.lastModified}`));
    for (const file of fileList) {
      const fingerprint = `${file.name}:${file.size}:${file.lastModified}`;
      if (!seen.has(fingerprint)) {
        seen.add(fingerprint);
        next.push(file);
      }
    }
    update({ pendingFiles: next });
    event.target.value = "";
  }

  if (keys.length === 0) {
    return <EmptyKeysState />;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      <div
        ref={messagesRef}
        className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-5 md:px-8 md:pt-8"
      >
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-5 pb-6">
          {messages.length === 0 ? (
            <div className="flex min-h-full flex-1 items-center justify-center py-12">
              <div className="max-w-xl text-center">
                <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-3xl bg-muted text-muted-foreground">
                  <MessageCircleIcon className="h-6 w-6" />
                </div>
                <h2 className="text-2xl font-medium tracking-tight">开始聊天</h2>
                <p className="mt-3 text-sm leading-7 text-muted-foreground">
                  在下方选择模型，输入消息开始对话。
                </p>
              </div>
            </div>
          ) : (
            messages.map((message, index) => message.role === "error" ? (
              <div
                key={message.id}
                role="status"
                className="flex max-w-[80%] items-start gap-2 self-start rounded-2xl rounded-tl-sm border border-destructive/25 bg-destructive/5 px-3 py-2 text-sm leading-6 text-destructive"
              >
                <CircleAlertIcon className="mt-1 size-4 shrink-0" aria-hidden />
                <p className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">
                  <span className="sr-only">请求失败：</span>
                  {message.content}
                </p>
              </div>
            ) : (
              <div
                key={message.id}
                className={cn(
                  "flex",
                  message.role === "user" ? "justify-end" : "justify-start",
                )}
              >
                <div className={cn("flex max-w-[80%] flex-col gap-1.5", message.role === "user" && "items-end")}>
                  <div
                    className={cn(
                      "rounded-2xl px-3 py-1.5 text-sm leading-6 break-words whitespace-pre-wrap",
                      message.role === "user"
                        ? "rounded-tr-sm bg-primary text-primary-foreground"
                        : "rounded-tl-sm border border-border/70 bg-muted/40 text-foreground",
                    )}
                  >
                    <MessageContent message={message} />
                  </div>
                  <MessageActions align={message.role === "user" ? "end" : "start"}>
                    {retryableMessageIds.includes(message.id) ? (
                      <MessageActionButton
                        onClick={() => void submitMessage(index)}
                        label="重发"
                        disabled={isSending || isDeletingMessage}
                        icon={<RefreshCwIcon className="h-[14px] w-[14px]" />}
                      />
                    ) : null}
                    {!imageSource(message) && <CopyButton text={message.content} />}
                    {!isSending ? (
                      <MessageActionButton
                        onClick={() => setDeleteTargetMessageId(message.id)}
                        label="删除"
                        disabled={isDeletingMessage}
                        destructive
                        icon={<Trash2Icon className="h-[14px] w-[14px]" />}
                      />
                    ) : null}
                  </MessageActions>
                </div>
              </div>
            ))
          )}

          {isSending ? (
            <div className="flex justify-start">
              <div className="flex max-w-[80%] flex-col gap-1.5">
                <div className="rounded-[1.75rem] rounded-tl-md border border-border/70 bg-muted/40 px-5 py-3 text-sm leading-7 text-muted-foreground">
                  {session.sendingImage ? "正在处理图片…" : "正在生成回复..."}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div className="shrink-0 px-3 pb-4 pt-3 md:px-8 md:pb-8 md:pt-4">
        <div className="mx-auto max-w-5xl">
          <div className="rounded-2xl border border-border/60 bg-background shadow-sm transition-colors focus-within:border-ring/60 focus-within:ring-3 focus-within:ring-ring/15">
            {pendingFiles.length > 0 ? (
              <div className="flex flex-wrap gap-2 px-4 pt-4">
                {pendingFiles.map((file) => (
                  <FileChip
                    key={`${file.name}-${file.size}-${file.lastModified}`}
                    file={file}
                    disabled={isSending}
                    onRemove={() => {
                      update({ pendingFiles: pendingFiles.filter((item) => item !== file) });
                    }}
                  />
                ))}
              </div>
            ) : null}
            <Textarea
              id="chat-input"
              value={input}
              onChange={(event) => update({ input: event.target.value })}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  if (!isSending) {
                    void submitMessage();
                  }
                }
              }}
              placeholder={imageMode
                ? (editOnly || pendingFiles.length ? "上传一张图片并描述要修改的内容" : "描述要生成的图片，或上传一张图片进行编辑")
                : "输入消息，Enter 发送，Shift + Enter 换行"}
              className="min-h-16 resize-none border-0 bg-transparent px-5 pt-4 pb-2 text-base shadow-none focus-visible:border-transparent focus-visible:ring-0 md:text-sm dark:bg-transparent"
            />
            {autoImage && (
              <div className="flex items-center gap-1 px-4 pb-1 text-xs text-indigo-600 dark:text-indigo-300" role="status">
                <ImageIcon className="size-3.5 shrink-0" />
                <span className="min-w-0 break-all">自动{hasImage ? "编辑" : "生图"} · {autoImage.key.name} · {autoImage.model}{imageSizeForPrompt(input) ? " · " + imageSizeForPrompt(input) : ""}</span>
                <Button variant="ghost" size="sm" className="h-6 shrink-0 px-1.5 text-xs" onClick={() => update({ manualModel: true })}>
                  改用对话
                </Button>
              </div>
            )}
            {(imageMode || autoImage) && <p className="px-5 pb-1 text-xs text-muted-foreground">仅使用本次描述和图片，发送可能产生费用。</p>}
            <div className="flex items-center gap-0.5 overflow-hidden px-2 pb-2 sm:gap-1.5 sm:px-4">
              <Input
                ref={fileInputRef}
                type="file"
                multiple={!imageMode}
                accept={imageMode ? imageTypes.join(",") : undefined}
                className="hidden"
                onChange={handleFileChange}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8 rounded-full text-muted-foreground hover:text-foreground"
                onClick={() => fileInputRef.current?.click()}
                disabled={isSending}
                aria-label={imageMode ? "上传编辑原图" : "上传图片或文件"}
              >
                <PaperclipIcon className="size-4" />
              </Button>
              <ChatModelMenu keys={keys} selectedKey={selectedKey} selectedModel={selectedModel}
                disabled={isSending} onSelect={selectModel} />
              <div className="ml-auto flex shrink-0 items-center">
                <Button
                  type="button"
                  onClick={isSending ? handleCancelSend : () => void submitMessage()}
                  disabled={isDeletingMessage || (!isSending && !input.trim() && pendingFiles.length === 0)}
                  aria-busy={isSending}
                  className={cn(
                    "size-10 rounded-full text-white shadow-none focus-visible:ring-neutral-200 disabled:text-white disabled:opacity-100",
                    isSending
                      ? "bg-primary focus-visible:border-primary disabled:bg-primary"
                      : "bg-primary focus-visible:border-primary disabled:bg-neutral-300",
                  )}
                  aria-label={isSending ? "取消发送" : "发送消息"}
                >
                  {isSending ? (
                    <SquareIcon className="size-5 fill-current stroke-current" />
                  ) : (
                    <ArrowUpIcon className="size-5 stroke-[2.5]" />
                  )}
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <AlertDialog
        open={Boolean(deleteTargetMessageId)}
        onOpenChange={(open) => {
          if (!open && !isDeletingMessage) {
            setDeleteTargetMessageId(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除这条消息？</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTargetMessage ? (
                <>
                  将删除
                  <span className="mx-1 font-medium text-foreground">
                    {deleteTargetMessage.role === "user" ? "用户消息" : "助手消息"}
                  </span>
                  ，此操作不可撤销。
                </>
              ) : (
                "此操作不可撤销。"
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteTargetMessageId(null)}
              disabled={isDeletingMessage}
            >
              取消
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                if (deleteTargetMessageId) {
                  void handleDeleteMessage(deleteTargetMessageId);
                }
              }}
              disabled={isDeletingMessage}
            >
              {isDeletingMessage ? "删除中..." : "确认删除"}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
