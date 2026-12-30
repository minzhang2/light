"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

type SwitchProps = Omit<React.ComponentProps<"button">, "onChange"> & {
  size?: "default" | "sm";
  checked?: boolean;
  onCheckedChange?: (checked: boolean) => void;
};

function Switch({
  size = "default",
  checked = false,
  onCheckedChange,
  className,
  disabled,
  type = "button",
  ...props
}: SwitchProps) {
  return (
    <button
      type={type}
      role="switch"
      aria-checked={checked}
      data-checked={checked ? "true" : "false"}
      disabled={disabled}
      className={cn(
        "peer inline-flex shrink-0 items-center rounded-full bg-muted px-0.5 transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 data-[checked=true]:bg-primary",
        size === "sm" ? "h-[19px] w-8" : "h-6 w-11 border border-transparent",
        className,
      )}
      onClick={() => {
        if (disabled) return;
        onCheckedChange?.(!checked);
      }}
      {...props}
    >
      <span
        className={cn(
          "block rounded-full shadow-sm transition-transform",
          size === "sm" ? "size-[15px] bg-white data-[checked=true]:translate-x-[13px]"
            : "size-5 bg-background data-[checked=true]:translate-x-5",
        )}
        data-checked={checked ? "true" : "false"}
      />
    </button>
  );
}

export { Switch };
