"use client";

import { ContextMenu as Primitive } from "@base-ui/react/context-menu";

export const ContextMenu = Primitive.Root;
export const ContextMenuTrigger = Primitive.Trigger;
export { DropdownMenuContent as ContextMenuContent, DropdownMenuItem as ContextMenuItem } from "./dropdown-menu";
