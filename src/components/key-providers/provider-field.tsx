import type { ReactNode } from "react";

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid items-start gap-1 sm:grid-cols-[60px_minmax(0,1fr)] sm:gap-3.5">
      <span className="text-xs leading-5 whitespace-nowrap text-foreground/80 sm:text-right sm:leading-[27px]">{label}</span>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
