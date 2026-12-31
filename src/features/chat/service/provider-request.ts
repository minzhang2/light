import "server-only";

import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList } from "node:net";

import { parseProviderEndpoint, ProviderError } from "@/features/key-providers/input";

const nonPublicAddresses = new BlockList();
const reservedIPv4: Array<[string, number]> = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
];
for (const [network, prefix] of reservedIPv4) nonPublicAddresses.addSubnet(network, prefix, "ipv4");
nonPublicAddresses.addSubnet("2001::", 23, "ipv6");
nonPublicAddresses.addSubnet("2001:db8::", 32, "ipv6");
nonPublicAddresses.addSubnet("2002::", 16, "ipv6");
nonPublicAddresses.addSubnet("3fff::", 20, "ipv6");

const publicIPv6 = new BlockList();
publicIPv6.addSubnet("2000::", 3, "ipv6");

function isPublicAddress({ address, family }: { address: string; family: number }) {
  return family === 4
    ? !nonPublicAddresses.check(address, "ipv4")
    : family === 6 && publicIPv6.check(address, "ipv6") && !nonPublicAddresses.check(address, "ipv6");
}

export async function requestChatProvider(target: URL, options: {
  method?: "GET" | "POST";
  headers: Record<string, string>;
  body?: string | Buffer;
  maxBytes?: number;
  stopAfterLine?: (line: string) => boolean;
  signal: AbortSignal;
}) {
  const url = parseProviderEndpoint(target.href);
  try {
    options.signal.throwIfAborted();
    const addresses = await lookup(url.hostname.replace(/^\[|\]$/g, ""), { all: true });
    const [address] = addresses;
    if (!address || addresses.some((entry) => !isPublicAddress(entry))) {
      throw new ProviderError("供应商接口必须指向可公网访问的 HTTPS 地址。");
    }

    // Pin the address validated above and retain TLS verification for the hostname.
    return await new Promise<Response>((resolve, reject) => {
      const outgoing = request(url, {
        method: options.method ?? "POST",
        headers: {
          ...options.headers,
          ...(options.body ? { "Content-Length": Buffer.byteLength(options.body) } : {}),
        },
        signal: options.signal,
        agent: false,
        family: address.family,
        lookup: (_hostname, _options, callback) => callback(null, address.address, address.family),
      }, async (incoming) => {
        try {
          const status = incoming.statusCode ?? 502;
          if (status >= 300 && status < 400) {
            incoming.destroy();
            throw new ProviderError("供应商接口返回了重定向，请填写最终地址。");
          }
          const chunks: Buffer[] = [];
          let size = 0;
          const stop = status >= 200 && status < 300 ? options.stopAfterLine : undefined;
          let partial = "";
          for await (const chunk of incoming) {
            const bytes = Buffer.from(chunk);
            size += bytes.length;
            if (size > (options.maxBytes ?? 4 * 1024 * 1024)) throw new ProviderError("供应商响应体积过大。");
            chunks.push(bytes);
            if (stop) {
              const lines = (partial + bytes.toString("utf8")).split("\n");
              partial = lines.pop() ?? "";
              if (lines.some(stop)) break;
            }
          }
          const body = [204, 205, 304].includes(status) ? null : Buffer.concat(chunks).toString("utf8");
          resolve(new Response(body, {
            status,
            headers: { "content-type": incoming.headers["content-type"] ?? "" },
          }));
        } catch (error) {
          reject(error);
        }
      });
      outgoing.on("error", reject);
      outgoing.end(options.body);
    });
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    throw new ProviderError("连接供应商失败。");
  }
}
