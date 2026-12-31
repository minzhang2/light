export function maskProviderKey(secret: string) {
  return secret.length >= 12 ? `${secret.slice(0, 4)}…${secret.slice(-4)}` : "••••••••";
}
