import type { Metadata } from "next";

import { DashboardPageHeader } from "@/components/dashboard-page-header";
import { ProviderManager } from "@/components/key-providers/provider-manager";

export const metadata: Metadata = {
  title: "Key 管理",
  description: "管理 AI 供应商、模型和 API Key",
};

export default function DashboardKeysPage() {
  return (
    <>
      <DashboardPageHeader title="Key 管理" />
      <ProviderManager />
    </>
  );
}
