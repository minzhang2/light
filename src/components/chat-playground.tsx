"use client";

import { useLayoutEffect, useRef, useState } from "react";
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
import { imageSource, imageTypes, validateImageInput } from "@/features/chat/image-message";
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
import { QueuedMessages } from "./chat-playground/queued-messages";
import type { QueuedChatTurn } from "./chat-playground/types";
import { STORAGE_KEY_ID, STORAGE_MODEL } from "./chat-playground/types";
import {
  withoutMessage,
  getRetryableUserMessageIds,
  makeMessageId,
  findKey,
} from "./chat-playground/utils";
import * as api from "./chat-playground/api";

export function ChatPlayground({
  keys,
  session,
  update,
  enqueue,
  removeQueuedTurn,
}: {
  keys: ChatKeyOption[];
  session: ChatState;
  update: (patch: Partial<Omit<ChatState, "localId">>) => void;
  enqueue: (turn: QueuedChatTurn) => void;
  removeQueuedTurn: (id: string) => void;
}) {
  const {
    sessionId, selectedKeyId, selectedModel, input, pendingFiles,
    messages, request, queue, isDeletingMessage, scrollPosition,
  } = session;
  const isSending = Boolean(request);
  const [deleteTargetMessageId, setDeleteTargetMessageId] = useState<string | null>(null);
  const { toast } = useToast();
  const messagesRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const selectedKey = findKey(keys, selectedKeyId);
  const imageMode = selectedKey?.imageModels.includes(selectedModel);
  const editOnly = selectedKey?.editModels.includes(selectedModel) ?? false;
  const canSubmit = !isDeletingMessage && (Boolean(input.trim()) || pendingFiles.length > 0);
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
    update({ selectedKeyId: key.id, selectedModel: model, textOnly: false });
    try {
      localStorage.setItem(STORAGE_KEY_ID, key.id);
      localStorage.setItem(STORAGE_MODEL, model);
    } catch {
      // Selection is still available for this session.
    }
  }

  function submitMessage(retryIndex?: number) {
    if (isDeletingMessage || (retryIndex !== undefined && (isSending || queue.length))) return;
    if (!selectedKey || !selectedModel) {
      toast({ tone: "error", message: "请先选择可用的供应商和模型。" });
      return;
    }

    const retry = retryIndex === undefined ? undefined : messages[retryIndex];
    if (retryIndex !== undefined && retry?.role !== "user") return;
    const content = retry?.content ?? input.trim();
    const files = retry ? [] : pendingFiles;
    if (!content && !files.length) return;

    if (imageMode) {
      const issue = retry?.content.includes("[本次临时附件]")
        ? "原图是临时附件，请重新上传并发送图片要求。"
        : validateImageInput(content, files.map((file) => file.type), editOnly);
      if (issue) {
        toast({ tone: "error", message: issue });
        return;
      }
    }

    enqueue({
      id: makeMessageId(),
      content,
      files,
      keyId: selectedKey.id,
      model: selectedModel,
      sendingImage: Boolean(imageMode),
      autoImage: !imageMode && !session.textOnly,
      retryMessageId: retry?.id,
    });
    if (!retry && fileInputRef.current) fileInputRef.current.value = "";
  }

  async function handleDeleteMessage(messageId: string) {
    if (isSending || queue.length || isDeletingMessage) {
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
                        onClick={() => submitMessage(index)}
                        label="重发"
                        disabled={isSending || queue.length > 0 || isDeletingMessage}
                        icon={<RefreshCwIcon className="h-[14px] w-[14px]" />}
                      />
                    ) : null}
                    {!imageSource(message) && <CopyButton text={message.content} />}
                    {!isSending && !queue.length ? (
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
                <div role="status" className="rounded-[1.75rem] rounded-tl-md border border-border/70 bg-muted/40 px-5 py-3 text-sm leading-7 text-muted-foreground">
                  {session.sendingImage ? "正在处理图片…" : "正在生成回复…"}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div className="shrink-0 px-3 pb-4 pt-3 md:px-8 md:pb-8 md:pt-4">
        <div className="mx-auto max-w-5xl">
          <QueuedMessages queue={queue} onRemove={removeQueuedTurn} />
          <div className="rounded-2xl border border-border/60 bg-background shadow-sm transition-colors focus-within:border-ring/60 focus-within:ring-3 focus-within:ring-ring/15">
            {pendingFiles.length > 0 ? (
              <div className="flex flex-wrap gap-2 px-4 pt-4">
                {pendingFiles.map((file) => (
                  <FileChip
                    key={`${file.name}-${file.size}-${file.lastModified}`}
                    file={file}
                    disabled={isDeletingMessage}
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
                  if (canSubmit) submitMessage();
                }
              }}
              placeholder={imageMode
                ? (editOnly || pendingFiles.length ? "上传图片并描述要编辑或合成的内容" : "描述要生成的图片，或上传原图进行编辑")
                : "输入消息，Enter 发送，Shift + Enter 换行"}
              className="min-h-16 resize-none border-0 bg-transparent px-5 pt-4 pb-2 text-base shadow-none focus-visible:border-transparent focus-visible:ring-0 md:text-sm dark:bg-transparent"
            />
            {!imageMode && (
              <div className="flex px-4 pb-1">
                <Button
                  type="button"
                  variant={session.textOnly ? "secondary" : "ghost"}
                  size="xs"
                  aria-label="自动使用图片工具"
                  aria-pressed={!session.textOnly}
                  onClick={() => update({ textOnly: !session.textOnly })}
                >
                  <ImageIcon aria-hidden />
                  {session.textOnly ? "本条仅用对话" : "自动使用图片工具"}
                </Button>
              </div>
            )}
            <div className="flex items-center gap-0.5 overflow-hidden px-2 pb-2 sm:gap-1.5 sm:px-4">
              <Input
                ref={fileInputRef}
                type="file"
                multiple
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
                aria-label={imageMode ? "上传编辑原图" : "上传图片或文件"}
              >
                <PaperclipIcon className="size-4" />
              </Button>
              <ChatModelMenu keys={keys} selectedKey={selectedKey} selectedModel={selectedModel}
                disabled={isDeletingMessage} onSelect={selectModel} />
              <div className="ml-auto flex shrink-0 items-center gap-2">
                {isSending && (
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    className="size-10 rounded-full"
                    aria-label="停止当前回复"
                    onClick={() => request?.abort()}
                  >
                    <SquareIcon className="size-4 fill-current" />
                  </Button>
                )}
                <Button
                  type="button"
                  onClick={() => submitMessage()}
                  disabled={!canSubmit}
                  className="size-10 rounded-full text-primary-foreground shadow-none disabled:bg-neutral-300 disabled:text-white disabled:opacity-100"
                  aria-label={isSending || queue.length ? "发送并排队" : "发送消息"}
                >
                  <ArrowUpIcon className="size-5 stroke-[2.5]" />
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
