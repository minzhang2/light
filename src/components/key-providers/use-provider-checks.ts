"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "@/components/ui/toast";
import {
  maxProviderModels, type CheckRequest, type ModelTest, type Balance, type Discovery, type ModelCatalog,
  type ProviderConnection, type ProviderProtocol, type ProviderSummary,
} from "@/features/key-providers/types";
import { isConversational, modelKind, refreshSelection } from "@/features/key-providers/models";
import { ProviderError } from "@/features/key-providers/input";
import { probeProtocols, protocolTargets, type ProtocolProbe } from "@/features/key-providers/protocol-detection";
import { batchMessage, testMessage } from "@/features/key-providers/test-messages";
import { balanceText } from "./balance-label";
import { messageFor, providerRequest, RequestError } from "./use-provider-manager";

type CheckMode = "balance" | "vision" | "image" | "edit" | "detect" | "protocol" | "single" | "batch";

export function useProviderChecks(provider: ProviderSummary | null, onSelection: (ids: string[]) => void) {
  const { toast, dismiss } = useToast();
  const [protocol, setProtocol] = useState<ProviderProtocol>(provider?.protocol ?? "responses");
  const [detectedModels, setDetectedModels] = useState(provider?.detectedModels ?? []);
  const [modelTests, setModelTests] = useState(provider?.modelTests ?? []);
  const [catalog, setCatalog] = useState<ModelCatalog>(provider?.modelCatalog ?? { entries: [] });
  const [probes, setProbes] = useState<ProtocolProbe[]>([]);
  const [trial, setTrialValue] = useState("");
  const setTrial = useCallback((value: string) => {
    setTrialValue(value);
    setProbes([]);
  }, []);
  const [progress, setProgress] = useState("");
  const [testing, setTesting] = useState("");
  const [fresh, setFresh] = useState<string[]>([]);
  const controller = useRef<AbortController | null>(null);
  const stop = useCallback(() => controller.current?.abort(), []);
  // Keep the original results while editing the same primary account.
  const beforeReplacement = useRef<Pick<ProviderSummary, "detectedModels" | "modelTests"> & {
    catalog: ModelCatalog; fresh: string[];
  } | null>(null);
  const resetForCopy = useCallback(() => {
    beforeReplacement.current = null;
    setModelTests([]);
    setTrialValue("");
    setProbes([]);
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

  const reset = useCallback((next?: ProviderProtocol, addressChanged = false) => {
    beforeReplacement.current = null;
    setProbes([]);
    if (next) setProtocol(next);
    // Chat Completions and Responses share the same model catalogue.
    if (addressChanged || !next || next === "anthropic" || protocol === "anthropic") {
      setDetectedModels([]);
      setFresh([]);
      setCatalog((old) => ({ ...old, at: undefined, entries: old.entries.filter((entry) => entry.custom) }));
    }
    setModelTests([]);
  }, [protocol]);

  const changePrimarySecret = useCallback((replacing: boolean) => {
    const previous = beforeReplacement.current;
    if (!replacing && previous) {
      setProbes([]);
      setDetectedModels(previous.detectedModels);
      setModelTests(previous.modelTests);
      setCatalog(previous.catalog);
      setFresh(previous.fresh);
      beforeReplacement.current = null;
      return;
    }
    reset();
    if (replacing) beforeReplacement.current = previous ?? { detectedModels, modelTests, catalog, fresh };
  }, [catalog, detectedModels, fresh, modelTests, reset]);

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
    mode: CheckMode, connection: ProviderConnection, selected: string[],
    { model: specificModel, onBalance }: { model?: string; onBalance?: (balance: Balance) => void } = {},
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
    const detect = async () => {
      showProgress("正在获取模型列表…");
      const data = await send<Discovery>({ ...connection, action: "detect" });
      apply(data);
      return data;
    };
    const canChat = (id: string) => isConversational(catalog.entries.find((item) => item.id === id)?.kind ?? modelKind(id));
    const pick = (data: Discovery) => {
      const model = data.catalog.entries.find((item) => isConversational(overrides.get(item.id)?.kind ?? item.kind));
      if (!model) throw new RequestError("没有可用的对话模型，可右键点击图像模型单独测试。", 400);
      return model.id;
    };
    const test = (model: string) => {
      setTesting(model);
      return send<ModelTest>({ ...connection, action: "test", model });
    };
    const record = (result: ModelTest) => {
      setModelTests((current) =>
        [result, ...current.filter((item) => item.model !== result.model)].slice(0, maxProviderModels));
    };

    try {
      if (mode === "balance") {
        showProgress("正在查询当前密钥余额…");
        const balance = await send<Balance>({ ...connection, action: "balance" });
        onBalance?.(balance);
        report(balanceText(balance) + "，保存后保留查询结果。");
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

      if (mode === "protocol") {
        if (trial.trim() && !canChat(trial.trim())) return report("请填写对话模型用于协议检测。", true);
        const targets = protocolTargets(connection.baseUrl);
        showProgress("正在逐项检测协议…");
        const results = await probeProtocols({
          targets, trial, signal, catalog, messageFor, onChange: setProbes,
          fallback: [...detectedModels, ...selected].filter(canChat),
          discover: ({ protocol, baseUrl }) => send<Discovery>({ ...connection, protocol, baseUrl, action: "detect" }),
          test: ({ protocol, baseUrl }, model) => send<ModelTest>({ ...connection, protocol, baseUrl, action: "test", model }),
        });
        const count = results.filter((row) => row.result?.ok).length;
        report(count ? `检测完成，${count} 种协议通过。请选择要使用的结果。` : "本次检测均未通过，请查看各项原因。", !count);
        return;
      }

      let model = specificModel || trial.trim() || selected.find(canChat) || detectedModels.find(canChat);
      if (model && !canChat(model)) return report("请右键点击图像模型，选择图片生成或编辑测试。", true);
      if (!model) model = pick(await detect());
      showProgress("测试中… " + model);
      const result = await test(model);
      record(result);
      report(testMessage(result, protocol), !result.ok);
    } catch (error) {
      if (signal.aborted && mode === "protocol") setProbes((current) => current.filter((item) => item.state === "done"));
      if (!signal.aborted) report(error instanceof ProviderError ? error.message : messageFor(error), true);
      else if (controller.current === task) report(mode === "detect" || mode === "balance" ? "已停止获取" : "已停止测试");
    } finally {
      controller.current = null;
      setTesting("");
      setProgress("");
    }
  }, [catalog, detectedModels, onSelection, protocol, report, showProgress, trial]);

  const applyProtocol = useCallback((row: ProtocolProbe, addressChanged: boolean) => {
    const result = row.result;
    if (!result?.ok || !probes.includes(row) || controller.current) return;
    if (addressChanged || row.protocol !== protocol) {
      reset(row.protocol, addressChanged);
      setModelTests([result]);
    } else {
      setProbes([]);
      setModelTests((current) => [result, ...current.filter((item) => item.model !== result.model)].slice(0, maxProviderModels));
    }
    report("已填入协议和地址，请保存供应商。");
  }, [probes, protocol, report, reset]);

  return { protocol, detectedModels, catalog, setCatalog, clear, modelTests, trial, setTrial, probes, applyProtocol,
    progress, testing, fresh, reset, changePrimarySecret, resetForCopy, report, run, stop };
}
