import { memo, useState } from "react";
import Image from "next/image";
import { DownloadIcon, ExpandIcon, XIcon, ZoomInIcon, ZoomOutIcon } from "lucide-react";

import { AlertDialog, AlertDialogContent, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export const GeneratedImage = memo(function GeneratedImage({ source }: { source: string }) {
  const [open, setOpen] = useState(false);
  const [zoom, setZoom] = useState(false);
  const [dimensions, setDimensions] = useState<{ width: number; height: number }>();
  const extension = source.split(";", 1)[0].split("/")[1];
  const download = (
    <Button nativeButton={false} render={<a href={source} download={"image." + extension} />}
      variant="outline" size="sm" className="gap-1.5 rounded-full bg-background px-3 text-xs text-foreground shadow-sm">
      <DownloadIcon className="size-3.5" />下载图片
    </Button>
  );

  return (
    <div className="flex max-w-full flex-col gap-2 py-1">
      <Button variant="ghost" aria-label="预览图片" className="group/preview relative block h-auto max-w-full cursor-zoom-in overflow-hidden rounded-lg border-0 p-0 active:translate-y-0"
        onClick={() => { setZoom(false); setOpen(true); }}>
        <Image src={source} unoptimized width={512} height={512} alt="生成的图片"
          onLoad={({ currentTarget }) => setDimensions({ width: currentTarget.naturalWidth, height: currentTarget.naturalHeight })}
          className="h-auto max-h-[55vh] w-auto max-w-full rounded-lg object-contain" />
        <span className="absolute right-2 bottom-2 rounded-full bg-black/55 p-1.5 text-white opacity-0 transition-opacity group-hover/preview:opacity-100 group-focus-visible/preview:opacity-100">
          <ExpandIcon className="size-3.5" />
        </span>
      </Button>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs tabular-nums text-muted-foreground">
          {dimensions && dimensions.width + " × " + dimensions.height}
        </span>
        {download}
      </div>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent className="fixed inset-0 flex h-dvh max-w-none flex-col rounded-none border-0 bg-black/90 p-0 text-white shadow-none">
          <div className="flex shrink-0 items-center gap-2 px-3 py-3 sm:px-5">
            <AlertDialogTitle className="mr-auto text-sm font-medium">
              图片预览
              {dimensions && <span className="ml-3 hidden font-normal tabular-nums text-white/65 sm:inline">
                {dimensions.width} × {dimensions.height}
              </span>}
            </AlertDialogTitle>
            <Button size="icon-sm" variant="ghost" aria-label={zoom ? "适应窗口" : "放大图片"}
              className="rounded-full hover:bg-white/15 hover:text-white" onClick={() => setZoom(!zoom)}>
              {zoom ? <ZoomOutIcon /> : <ZoomInIcon />}
            </Button>
            {download}
            <Button size="icon" variant="ghost" aria-label="关闭预览" className="rounded-full hover:bg-white/15 hover:text-white"
              onClick={() => setOpen(false)}><XIcon className="size-5" /></Button>
          </div>
          <div className="flex min-h-0 flex-1 overflow-auto overscroll-contain px-3 pb-5 sm:px-6"
            onClick={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
            <Button variant="ghost" aria-label={zoom ? "缩小至窗口大小" : "查看原图"}
              className={cn("m-auto block h-auto rounded-none border-0 p-0 hover:bg-transparent active:translate-y-0",
                zoom ? "cursor-zoom-out" : "max-h-full max-w-full cursor-zoom-in")}
              onClick={() => setZoom(!zoom)}>
              <Image unoptimized src={source} width={dimensions?.width ?? 1024} height={dimensions?.height ?? 1024}
                className={cn("h-auto w-auto select-none object-contain", zoom ? "max-w-none" : "max-h-[calc(100dvh-5rem)] max-w-full")}
                alt="生成的图片大图" />
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
});
