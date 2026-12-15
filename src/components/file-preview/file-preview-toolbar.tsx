import type { ReactNode } from "react";
import { X } from "lucide-react";

export function FilePreviewToolbar({
  filename,
  details,
  children,
  onClose,
}: {
  filename: string;
  details?: string;
  children: ReactNode;
  onClose: () => void;
}) {
  return (
    <header
      id="file-preview-toolbar"
      onClick={(event) => event.stopPropagation()}
      className="z-10 flex h-11 min-h-11 shrink-0 items-center justify-between gap-3 border-b border-[#eeeeef] bg-white px-3 print:hidden sm:px-4"
    >
      <div className="flex min-w-0 items-center">
        <span className="truncate text-[13px] font-medium text-[#3f4148]">{filename}</span>
        {details ? (
          <span className="ml-2 hidden max-w-56 truncate text-[11px] text-[#85878d] sm:inline">
            {details}
          </span>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {children}
        <button
          type="button"
          aria-label="Close preview"
          title="Close preview"
          onClick={onClose}
          className="inline-flex size-7 items-center justify-center rounded-full text-[#5f6368] transition-colors hover:bg-[#f1f3f4] hover:text-[#202124] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
        >
          <X aria-hidden="true" className="size-3.5 shrink-0" />
        </button>
      </div>
    </header>
  );
}
