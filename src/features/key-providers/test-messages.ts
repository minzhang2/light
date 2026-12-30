import { providerProtocols, type ModelTest, type ProviderProtocol } from "./types";

export function testMessage(result: ModelTest, protocol?: ProviderProtocol) {
  const { model, ok, latency, message } = result;
  const via = protocol ? " 通过 " + providerProtocols[protocol] + " 协议" : " ";
  const elapsed = latency < 1000 ? latency + " ms" : Number((latency / 1000).toFixed(2)) + " 秒";
  const capability = message.split(" · ")[0];
  const prefix = ["图片生成", "图片编辑", "图片理解"].includes(capability) ? capability + " · " : "";
  return ok ? prefix + model + via + "在 " + elapsed + " 内响应"
    : model + via + "没有响应，" + message;
}

export function batchMessage(results: ModelTest[], skipped = 0) {
  const failures = results.filter((result) => !result.ok);
  const first = failures[0];
  const summary = first
    ? results.length + " 个模型中有 " + failures.length + " 个没有响应，" + first.model + " · " + first.message
    : results.length + " 个模型全部可用";
  return { message: summary + (skipped ? " · 已跳过 " + skipped + " 个非对话模型" : ""), error: !!first };
}
