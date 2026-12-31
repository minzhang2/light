export const providerProtocols = {
  openai: "OpenAI 兼容",
  responses: "OpenAI Responses",
  anthropic: "Anthropic 兼容",
};

export type ProviderProtocol = keyof typeof providerProtocols;
export const maxProviderKeys = 20;
export const maxProviderModels = 500;
export const defaultGptModel = "gpt-6.2-sol";

export const modelKinds = {
  chat: "对话", vision: "图片理解", image: "图片生成", edit: "图片编辑", other: "其他",
};
export type ModelKind = keyof typeof modelKinds;
export type ModelDetail = {
  id: string; kind: ModelKind; probeCost?: number; context?: number; custom?: boolean; maker?: string; released?: string;
};
export type ModelCatalog = { entries: ModelDetail[]; at?: string; defaultOnly?: boolean; manualIds?: string[] };
export type Discovery = { models: string[]; catalog: ModelCatalog };
export const balanceLabels = {
  wallet: "账户余额", key: "密钥剩余", subscription: "套餐剩余", usage: "密钥已用",
};
export type Balance = {
  value: string;
  at: string;
  source: "Magpie" | "API";
  kind?: keyof typeof balanceLabels;
  otherValues?: string[];
};

export type KeySettings = {
  note?: string;
  enabled?: boolean;
  concurrency?: number;
  manualBalance?: number;
  balance?: Balance | null;
  spendLimit?: number;
  spendPeriod?: "day" | "month" | "total";
};

export type ModelTest = {
  model: string;
  ok: boolean;
  message: string;
  latency: number;
  at: string;
};

export type ProbeResult = ModelTest & { resolvedBase?: string };

export type ProviderConnection = {
  baseUrl: string;
  protocol: ProviderProtocol;
  key: { id?: string; secret?: string };
  providerId?: string;
  updatedAt?: string;
};

export type CheckRequest = ProviderConnection & (
  | { action: "detect" }
  | { action: "probe"; model: string }
  | { action: "balance" }
  | { action: "image" | "edit"; model: string }
  | { action: "test" | "vision"; model: string }
);

export type ProviderSummary = {
  id: string;
  name: string;
  baseUrl: string;
  protocol: ProviderProtocol;
  models: string[];
  detectedModels: string[];
  modelCatalog: ModelCatalog;
  balance: Balance | null;
  usage?: { model: string; sessions: number }[];
  modelTests: ModelTest[];
  keys: ({ id: string; masked: string } & KeySettings)[];
  enabled: boolean;
  updatedAt: string;
};

export type ProviderInput = Pick<ProviderSummary, "name" | "baseUrl" | "protocol" | "enabled" | "models"> & {
  keys: (ProviderConnection["key"] & KeySettings)[];
  detectedModels?: string[];
  modelCatalog?: ModelCatalog;
  balance?: Balance | null;
  modelTests?: ModelTest[];
};

export type ProviderCopySource = Pick<ProviderSummary, "id" | "updatedAt">;

export type ProviderSyncStatus = "available" | "unconfigured" | "remote";

export type ProviderList = {
  providers: ProviderSummary[];
  pinned: string[];
  syncStatus: ProviderSyncStatus;
};

export const maxBackupBytes = 64 * 1024 * 1024;

export type BackupPreview = {
  canRestoreOrder?: boolean;
  source: "Magpie" | "CC Switch" | "Light";
  items: {
    id: string;
    name: string;
    host: string;
    protocol: ProviderProtocol;
    modelCount: number;
    keyCount: number;
    enabled: boolean;
  }[];
  skipped: { reason: string; count: number }[];
};
