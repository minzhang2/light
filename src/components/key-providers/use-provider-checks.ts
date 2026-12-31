"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/ui/toast";
import {
  maxProviderModels, providerProtocols, type CheckRequest, type ModelTest, type Balance, type Discovery, type ModelCatalog,
  type ProviderConnection, type ProviderProtocol, type ProviderSummary,
} from "@/features/key-providers/types";
import { isConversational, modelKind, refreshSelection } from "@/features/key-providers/models";
import { batchMessage, testMessage } from "@/features/key-providers/test-messages";
import { messageFor, providerRequest, RequestError } from "./use-provider-manager";

type CheckMode = "balance" | "vision" | "image" | "edit" | "detect" | "protocol" | "single" | "batch";
const detectionOrder = ["responses", "openai", "anthropic"] as const satisfies readonly ProviderProtocol[];

export function useProviderChecks(provider: ProviderSummary | null, onSelection: (ids: string[]) => void) {
  const { toast, dismiss } = useToast();
  const [protocol, setProtocol] = useState<ProviderProtocol>(provider?.protocol ?? detectionOrder[0]);
  const [detectedModels, setDetectedModels] = useState(provider?.detectedModels ?? []);
  const [modelTests, setModelTests] = useState(provider?.modelTests ?? []);
  const [balance, setBalance] = useState(provider?.balance ?? null);
  const [catalog, setCatalog] = useState<ModelCatalog>(provider?.modelCatalog ?? { entries: [] });
  const [trial, setTrial] = useState("");
  const [progress, setProgress] = useState("");
  const [testing, setTesting] = useState("");
  const [fresh, setFresh] = useState<string[]>([]);
  const controller = useRef<AbortController | null>(null);
  const stop = useCallback(() => controller.current?.abort(), []);
  const resetForCopy = useCallback(() => {
    setModelTests([]);
    setBalance(null);
    setTrial("");
    setFresh([]);
    dismiss("provider-check");
  }, [dismiss]);
  useEffect(() => () => {
    controller.current?.abort();
    controller.current = null;
    dismiss("provider-check");
  }, [dismiss]);

  const showProgress = useCallback((message: string) => {
    setProgress(message);
    toast({ id: "provider-check", message, duration: 0 });
  }, [toast]);

  const reset = useCallback((next?: ProviderProtocol) => {
    if (next) setProtocol(next);
    // Chat Completions and Responses share the same model catalogue.
    if (!next) setBalance(null);
    if (!next || next === "anthropic" || protocol === "anthropic") {
      setDetectedModels([]);
      setFresh([]);
      setCatalog((old) => ({ ...old, at: undefined, entries: old.entries.filter((entry) => entry.custom) }));
    }
    setModelTests([]);
  }, [protocol]);

  const clear = useCallback(() => {
    setDetectedModels([]);
    setFresh([]);
    setModelTests([]);
    setCatalog((old) => ({ ...old, at: undefined, entries: old.entries.filter((entry) => entry.custom) }));
  }, []);

  const report = useCallback((message: string, error = false) => {
    toast({ id: "provider-check", message, tone: error ? "error" : "success", duration: error ? 5000 : 3200 });
  }, [toast]);

  const run = useCallback(async (
    mode: CheckMode, connection: ProviderConnection, selected: string[], specificModel?: string,
  ) => {
    if (controller.current) return;
    if (!connection.baseUrl.trim()) return report("请先填写 Base URL。", true);
    if (!connection.key.id && !connection.key.secret) return report("请先填写当前使用的密钥。", true);
    const task = new AbortController();
    controller.current = task;
    const { signal } = task;
    const send = async <T,>(body: CheckRequest) => {
      const result = await providerRequest<T>("/check", { method: "POST", body: JSON.stringify(body), signal });
      signal.throwIfAborted();
      return result;
    };
    const overrides = new Map(catalog.entries.filter((item) => item.custom).map((item) => [item.id, item]));
    const apply = (data: Discovery) => {
      setDetectedModels(data.models);
      setCatalog({
        ...catalog, ...data.catalog,
        entries: [...overrides.values(), ...data.catalog.entries.filter((entry) => !overrides.has(entry.id))],
      });
    };
    const detect = async (candidate = protocol) => {
      showProgress("正在获取模型列表…");
      const data = await send<Discovery>({ ...connection, protocol: candidate, action: "detect" });
      if (candidate === protocol) apply(data);
      return data;
    };
    const canChat = (id: string) => isConversational(catalog.entries.find((item) => item.id === id)?.kind ?? modelKind(id));
    const pick = (data: Discovery) => {
      const model = data.catalog.entries.find((item) => isConversational(overrides.get(item.id)?.kind ?? item.kind));
      if (!model) throw new RequestError("没有可用的对话模型，可右键点击图像模型单独测试。", 400);
      return model.id;
    };
    const test = (model: string, protocol = connection.protocol) => {
      setTesting(model);
      return send<ModelTest>({ ...connection, protocol, action: "test", model });
    };
    const record = (result: ModelTest) => {
      setModelTests((current) =>
        [result, ...current.filter((item) => item.model !== result.model)].slice(0, maxProviderModels));
    };

    try {
      if (mode === "balance") {
        showProgress("正在查询当前密钥余额…");
        const value = await send<Balance>({ ...connection, action: "balance" });
        setBalance(value);
        report("当前余额 " + value.value + "，保存后会显示在列表中。");
        return;
      }
      if ((mode === "image" || mode === "edit" || mode === "vision") && specificModel) {
        setTesting(specificModel);
        showProgress("测试中… " + specificModel);
        const result = await send<ModelTest>({ ...connection, action: mode, model: specificModel });
        record(result);
        report(testMessage(result), !result.ok);
        return;
      }
      if (mode === "detect") {
        const { models } = await detect();
        const { added, removed, retained, limited } = refreshSelection(detectedModels, models, selected, catalog.manualIds);
        const dropped = selected.length - retained.length;
        if (detectedModels.length) {
          const known = new Set(models);
          setFresh((old) => [...new Set([...old.filter((id) => known.has(id)), ...added])]);
        }
        if (dropped) onSelection(retained);
        const summary = ["已获取 " + models.length + " 个模型"];
        if (detectedModels.length) {
          if (added.length) summary.push("新增 " + added.length + " 个（" + added.slice(0, 3).join("、") + (added.length > 3 ? "…" : "") + "）");
          if (removed.length) summary.push("不再提供 " + removed.length + " 个");
          if (dropped) summary.push("已取消选择 " + dropped + " 个");
          if (!added.length && !removed.length && !limited) summary.push("列表无变化");
        }
        if (limited) summary.push("已达列表上限，保留原选择");
        report(summary.join(" · "));
        return;
      }
      if (mode === "batch") {
        if (!selected.length) return report("请先选择模型。", true);
        const ids = [...new Set(selected)];
        selected = ids.filter(canChat);
        const skipped = ids.length - selected.length;
        if (!selected.length) return report("请先选择对话模型。图像模型可右键单独测试。", true);
        const results: ModelTest[] = [];
        for (const [index, model] of selected.entries()) {
          showProgress("测试中… " + (index + 1) + "/" + selected.length + " · " + model);
          const result = await test(model);
          results.push(result);
          record(result);
        }
        const summary = batchMessage(results, skipped);
        report(summary.message, summary.error);
        return;
      }

      let model = specificModel || trial.trim() || selected.find(canChat) || detectedModels.find(canChat);
      if (model && !canChat(model)) return report("请右键点击图像模型，选择图片生成或编辑测试。", true);
      if (mode === "protocol") {
        let catalogueProtocol: ProviderProtocol = detectionOrder[0];
        let catalogue: Discovery | undefined;
        if (!model) {
          try {
            catalogue = await detect(catalogueProtocol);
          } catch (error) {
            if (!(error instanceof RequestError) || (error.status !== 502 && error.upstreamStatus === undefined)) throw error;
            // An Anthropic endpoint may require x-api-key even to enumerate models.
            catalogueProtocol = "anthropic";
            catalogue = await detect(catalogueProtocol);
          }
          model = pick(catalogue);
        }
        const failures: string[] = [];
        for (const candidate of detectionOrder) {
          const label = providerProtocols[candidate];
          showProgress("正在逐个检测协议… " + label + " · " + model);
          const result = await test(model, candidate);
          if (result.ok) {
            if (candidate !== protocol) reset(candidate);
            if (catalogue && (candidate === "anthropic") === (catalogueProtocol === "anthropic")) {
              apply(catalogue);
            }
            record(result);
            report(testMessage(result, candidate));
            return;
          }
          if (candidate === protocol) record(result);
          failures.push(label + " " + result.message);
        }
        report(failures.join("，"), true);
        return;
      }
      if (!model) model = pick(await detect());
      showProgress("测试中… " + model);
      const result = await test(model);
      record(result);
      report(testMessage(result, protocol), !result.ok);
    } catch (error) {
      if (!signal.aborted) report(messageFor(error), true);
      else if (controller.current === task) report(mode === "detect" || mode === "balance" ? "已停止获取" : "已停止测试");
    } finally {
      controller.current = null;
      setTesting("");
      setProgress("");
    }
  }, [catalog, detectedModels, onSelection, protocol, report, reset, showProgress, trial]);

  return { protocol, detectedModels, catalog, setCatalog, balance, clear, modelTests, trial, setTrial,
    progress, testing, fresh, reset, resetForCopy, report, run, stop };
}
