import { useMemo, useState } from "react";
import { CheckIcon, CircleCheckIcon, CircleXIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { groupModels } from "@/features/key-providers/model-order";
import { testMessage } from "@/features/key-providers/test-messages";
import {
  contextLabel, isConversational, isImageModel, latestModels, modelKind, modelLabel, splitModels,
} from "@/features/key-providers/models";
import { maxProviderModels, modelKinds, type ModelCatalog, type ModelTest, type ProviderSummary } from "@/features/key-providers/types";
import { cn } from "@/lib/utils";
import { Field } from "./provider-field";

type TestMode = "single" | "vision" | "image" | "edit";
type ImageTest = { id: string; mode: "image" | "edit" };

export const segmentStyle = (active: boolean) => cn(
  "h-[23px] rounded-md px-1.5 sm:px-2.5 font-normal text-muted-foreground",
  active && "border-border bg-background text-foreground shadow-sm hover:bg-background",
);

type ModelPickerProps = {
  models: string[];
  detected: string[];
  tests: ModelTest[];
  testing: string;
  fresh: string[];
  onStop: () => void;
  catalog: ModelCatalog;
  usage: ProviderSummary["usage"];
  disabled: boolean;
  onChange: (models: string[]) => void;
  onCatalog: (catalog: ModelCatalog) => void;
  onError: (message: string, error: boolean) => void;
  onTest: (mode: TestMode, model: string) => void;
  onTestSelected: () => void;
  onDetect: () => void;
  onClear: () => void;
};

const tabs = ["供应商列表", "仅所选", "每系最新", "仅看用量"] as const;

export function ModelPicker({
  models, detected, tests, testing, fresh, onStop, catalog, usage, disabled,
  onChange, onCatalog, onError, onTest, onTestSelected, onDetect, onClear,
}: ModelPickerProps) {
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<typeof tabs[number]>(models.length && detected.length ? "仅所选" : "供应商列表");
  const [expanded, setExpanded] = useState(false);
  const newModels = useMemo(() => new Set(fresh), [fresh]);
  const [imageTest, setImageTest] = useState<ImageTest | null>(null);
  const selected = useMemo(() => new Set(models), [models]);
  const results = useMemo(() => new Map(tests.map((test) => [test.model, test])), [tests]);
  const details = useMemo(() => new Map(catalog.entries.map((item) => [item.id, item])), [catalog]);
  const sessions = useMemo(() => new Map(usage?.map((item) => [item.model, item.sessions])), [usage]);
  const { main, images } = useMemo(() => splitModels([...detected, ...models], details), [detected, models, details]);
  const matches = useMemo(() => {
    const pool = tab === "每系最新" ? latestModels(main) :
      tab === "仅看用量" ? main.filter((id) => sessions.has(id)) : main;
    const term = query.trim().toLowerCase();
    return pool.filter((id) => {
      const kind = details.get(id)?.kind ?? modelKind(id);
      return [id, modelLabel(id), modelKinds[kind]].some((text) => text.toLowerCase().includes(term));
    });
  }, [tab, main, sessions, query, details]);
  const groups = useMemo(() => groupModels(matches, details), [matches, details]);
  const { visibleGroups, hidden } = useMemo(() => {
    const picksOnly = tab === "仅所选" && main.some((id) => selected.has(id));
    const ids = groups.flatMap((group) => group.ids);
    const shown = new Set(ids.filter((id, index) => query.trim() || selected.has(id) || newModels.has(id) || (!picksOnly && index < 80)));
    const visibleGroups = expanded ? groups : groups.map((group) => ({
      name: group.name,
      ids: group.ids.filter((id) => shown.has(id)),
    })).filter((group) => group.ids.length);
    return { visibleGroups, hidden: ids.length - shown.size };
  }, [groups, tab, main, selected, newModels, expanded, query]);
  const [showTests, setShowTests] = useState(false);

  function select(items: string[], checked: boolean) {
    const ids = new Set(items);
    const next = checked ? [...new Set([...models, ...items])] : models.filter((id) => !ids.has(id));
    if (next.length > maxProviderModels) {
      onError("最多可选 " + maxProviderModels + " 个模型。", true);
      return;
    }
    onChange(next);
  }

  function bulkActions(ids: string[]) {
    return (
      <>
        <Button variant="outline" disabled={disabled || !ids.length} onClick={() => select(ids, true)}>全选</Button>
        <Button variant="outline" disabled={disabled || !ids.length} onClick={() => select(ids, false)}>全不选</Button>
      </>
    );
  }

  async function copyId(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      onError("已复制模型 ID。", false);
    } catch {
      onError("无法复制，请检查浏览器的剪贴板权限。", true);
    }
  }

  function testSelection() {
    const chat = models.some((id) => isConversational(details.get(id)?.kind ?? modelKind(id)));
    const image = images.find((id) => selected.has(id));
    if (!chat && image) {
      const kind = details.get(image)?.kind ?? modelKind(image);
      setImageTest({ id: image, mode: kind === "edit" ? "edit" : "image" });
      return;
    }
    onTestSelected();
  }

  function renderChip(id: string) {
    const active = selected.has(id);
    const result = results.get(id);
    const detail = details.get(id);
    const kind = detail?.kind ?? modelKind(id);
    const image = isImageModel(kind);
    return (
      <ContextMenu key={id}>
        <ContextMenuTrigger className="max-w-full">
          <Button variant="outline" aria-pressed={active} disabled={disabled}
            title={[id, testing === id ? "测试中…" : result && testMessage(result), "右键可单独测试这个模型"].filter(Boolean).join("\n")}
            className={cn("h-6 max-w-full gap-1 rounded-full px-2 font-normal text-muted-foreground",
              active && "border-indigo-400 bg-indigo-500/10 text-indigo-600 hover:bg-indigo-500/15 dark:text-indigo-300")}
            onClick={() => select([id], !active)}>
            <CheckIcon className={cn("size-3", !active && "invisible")} />
            <span className="truncate">{modelLabel(id)}</span>
            {!image && !active && newModels.has(id) && <span className="rounded bg-indigo-500/10 px-1 text-[10px] text-indigo-500">新</span>}
            {!image && kind !== "chat" && <span className="text-xs">{modelKinds[kind]}</span>}
            {!image && detail?.context && <span className="rounded bg-muted px-1 text-[10px] text-muted-foreground">{contextLabel(detail.context)}</span>}
            {!image && sessions.has(id) && <span className="text-xs">{sessions.get(id)} 个会话</span>}
            {testing === id ? <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-amber-500" /> :
              result && <span className={cn("size-1.5 shrink-0 rounded-full", result.ok ? "bg-emerald-500" : "bg-red-500")} />}
          </Button>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-36">
          {isConversational(kind) && (
            <ContextMenuItem disabled={disabled} onClick={() => onTest("single", id)}>测试此模型</ContextMenuItem>
          )}
          {kind === "vision" && (
            <ContextMenuItem disabled={disabled} onClick={() => onTest("vision", id)}>测试图片理解</ContextMenuItem>
          )}
          {image && (
            <>
              <ContextMenuItem disabled={disabled} onClick={() => setImageTest({ id, mode: "image" })}>测试图片生成</ContextMenuItem>
              <ContextMenuItem disabled={disabled} onClick={() => setImageTest({ id, mode: "edit" })}>测试图片编辑</ContextMenuItem>
            </>
          )}
          <ContextMenuItem onClick={() => void copyId(id)}>复制模型 ID</ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    );
  }

  return (
    <>
      <Field label="模型">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="flex flex-wrap rounded-lg bg-muted p-0.5">
              {tabs.map((label) => (
                <Button key={label} variant="ghost" aria-pressed={tab === label} className={segmentStyle(tab === label)}
                  onClick={() => { setTab(label); setExpanded(false); }}>{label}</Button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {bulkActions(matches)}
            <Input aria-label="搜索模型" placeholder="搜索模型或能力" className="min-w-24 flex-1" value={query}
              onChange={(event) => setQuery(event.target.value)} />
          </div>
          <div className="flex max-h-[min(40dvh,260px)] flex-wrap gap-1 overflow-y-auto py-0.5">
            {visibleGroups.map(({ name, ids }) => (
              <div className="contents" key={name}>
                {visibleGroups.length > 1 && <span className="mt-1.5 w-full text-[11px] text-muted-foreground first:mt-0">{name}</span>}
                {ids.map(renderChip)}
              </div>
            ))}
            {hidden > 0 && <Button variant="outline" className="h-6 rounded-full px-2 text-muted-foreground"
              aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? "收起" : "显示其余 " + hidden + " 个"}</Button>}
            {!visibleGroups.length && !hidden && <span className="text-xs text-muted-foreground">
              {tab === "仅看用量" ? "没有匹配的本地会话记录" : !main.length ? (images.length ? "该列表仅包含图像模型" : "请获取模型") : "没有匹配的模型"}
            </span>}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button variant="outline" className="px-1 sm:px-2" disabled={disabled}
              title="使用当前地址和密钥刷新供应商列表"
              onClick={onDetect}>获取模型</Button>
            <Button variant="outline" className="px-1 sm:px-2" disabled={disabled && !testing}
              title={testing ? "停止测试" : "向每个已选对话模型发一个极小请求，找出无响应的模型。右键可单独测试"}
              onClick={testing ? onStop : testSelection}>{testing ? "停止" : "测试模型"}</Button>
            {catalog.at && <span className="text-[11.5px] text-muted-foreground">获取于 {new Date(catalog.at).toLocaleString("zh-CN")}</span>}
            {(detected.length > 0 || tests.length > 0) && (
              <Button variant="outline" title="保留已选模型，清除检测列表和测试记录"
                disabled={disabled} onClick={() => {
                  onClear();
                  setTab("供应商列表");
                  setQuery("");
                  setExpanded(false);
                  setShowTests(false);
                }}>清除</Button>
            )}
            {tests.length > 0 && <Button variant="ghost" size="sm" aria-expanded={showTests}
              onClick={() => setShowTests(!showTests)}>{showTests ? "收起测试结果" : "测试结果 · " + tests.length}</Button>}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            聊天可用模型
            <Select value={catalog.defaultOnly ? "default" : "all"} disabled={disabled}
              onValueChange={(value) => onCatalog({ ...catalog, defaultOnly: value === "default" })}>
              <SelectTrigger aria-label="聊天可用模型" className="w-40">
                <SelectValue>{catalog.defaultOnly ? "仅默认模型" : "全部已选对话模型"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部已选对话模型</SelectItem>
                <SelectItem value="default">仅默认模型</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {showTests && tests.length > 0 && (
            <div className="max-h-52 divide-y overflow-y-auto rounded-xl border">
              {tests.map((result) => {
                const kind = details.get(result.model)?.kind ?? modelKind(result.model);
                return (
                  <div key={result.model} className="flex items-center gap-2 px-3 py-2 text-xs">
                    {result.ok ? <CircleCheckIcon className="size-4 shrink-0 text-emerald-600" />
                      : <CircleXIcon className="size-4 shrink-0 text-red-500" />}
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium" title={result.model}>{result.model}</div>
                      <div className="text-muted-foreground">{result.message} · {new Date(result.at).toLocaleString("zh-CN")}</div>
                    </div>
                    <span className="text-muted-foreground tabular-nums">{result.latency} ms</span>
                    {kind !== "other" && (
                      <Button variant="ghost" size="sm" disabled={disabled} aria-label={"重新测试 " + result.model}
                        onClick={() => {
                          if (isImageModel(kind)) {
                            setImageTest({ id: result.model, mode: result.message.startsWith("图片编辑") ? "edit" : "image" });
                          } else onTest(result.message.startsWith("图片理解") ? "vision" : "single", result.model);
                        }}>重测</Button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Field>
      {images.length > 0 && (
        <Field label="图像模型">
          <div role="group" aria-label="图像模型" className="space-y-1.5">
            <div className="flex items-center gap-1.5">{bulkActions(images)}</div>
            <div className="flex max-h-[min(40dvh,260px)] flex-wrap gap-1 overflow-y-auto py-0.5">
              {images.map(renderChip)}
            </div>
          </div>
        </Field>
      )}
      {imageTest && (
        <AlertDialog open onOpenChange={(open) => { if (!open) setImageTest(null); }}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>{imageTest.mode === "edit" ? "测试图片编辑" : "测试图片生成"}</AlertDialogTitle>
              <AlertDialogDescription className="break-words">
                将使用 {modelLabel(imageTest.id)} {imageTest.mode === "edit" ? "编辑内置样图" : "生成一张测试图"}，可能产生费用。结果图片不会保存。
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <Button variant="outline" onClick={() => setImageTest(null)}>取消</Button>
              <Button disabled={disabled} onClick={() => {
                setImageTest(null);
                onTest(imageTest.mode, imageTest.id);
              }}>确认测试</Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}
