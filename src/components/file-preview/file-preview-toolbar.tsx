import type { ReactNode } from "react";
import { X } from "lucide-react";
import { FileTypeIcon } from "@/components/file-type-icon";

export function FilePreviewToolbar({
  filename,
  mimeType,
  badge,
  children,
  onClose,
}: {
  filename: string;
  mimeType?: string;
  badge?: ReactNode;
  children: ReactNode;
  onClose: () => void;
}) {
  return (
    <header
      id="file-preview-toolbar"
      onClick={(event) => event.stopPropagation()}
      className="z-10 flex h-12 min-h-12 shrink-0 items-center justify-between gap-3 border-b border-white/[0.08] bg-[#141414] px-3 print:hidden sm:px-4"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <FileTypeIcon fileName={filename} mimeType={mimeType} size={22} />
        <span className="truncate text-[13px] font-medium tracking-[-0.01em] text-foreground">
          {filename}
        </span>
        {badge}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {children}
        <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-white/[0.08]" />
        <button
          type="button"
          aria-label="Close preview"
          title="Close preview (Esc)"
          onClick={onClose}
          className="inline-flex size-7 items-center justify-center rounded-full text-[#8e8e98] transition-[background-color,color,transform] duration-100 hover:bg-white/[0.06] hover:text-foreground active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#155EEF]/50"
        >
          <X aria-hidden="true" className="h-4 w-4 shrink-0" strokeWidth={1.75} />
        </button>
      </div>
    </header>
  );
}
