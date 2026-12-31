import { balanceLabels, type Balance } from "@/features/key-providers/types";

export function balanceText(balance: Balance, showOtherValues = false) {
  const label = balance.kind && balanceLabels[balance.kind];
  const value = showOtherValues ? [balance.value, ...(balance.otherValues ?? [])].join(" / ") : balance.value;
  return label ? label + " " + value : value;
}

export function balanceTitle(balance: Balance) {
  return [balanceText(balance, true), balance.source,
    new Date(balance.at).toLocaleString("zh-CN")].join(" · ");
}
