import { useEffect, useMemo, useRef, useState } from "react";
import { getResizeDimensions, type ImageSize } from "../../lib/resize";

const MAX_WIDTH = 4096;
const PRESETS = [1024, 2048, 4096];

interface ResizeDialogProps {
  isOpen: boolean;
  imageCount: number;
  /** Natural size of the first queued image, used for the size preview. */
  sourceSize: ImageSize | null;
  defaultWidth: number;
  isApplying: boolean;
  onClose: () => void;
  onApply: (width: number) => void;
}

export function ResizeDialog({
  isOpen,
  imageCount,
  sourceSize,
  defaultWidth,
  isApplying,
  onClose,
  onApply,
}: ResizeDialogProps) {
  const [widthInput, setWidthInput] = useState(String(defaultWidth));
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setWidthInput(String(defaultWidth));
    const frame = requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [defaultWidth, isOpen]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  const value = Number(widthInput);
  const isValid = Number.isFinite(value) && value >= 1 && value <= MAX_WIDTH;
  const dimensions = useMemo(
    () => (sourceSize && isValid ? getResizeDimensions(sourceSize, value) : null),
    [isValid, sourceSize, value]
  );

  if (!isOpen) return null;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!isValid || isApplying) return;
    onApply(Math.round(value));
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="resize-dialog-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isApplying) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl"
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 id="resize-dialog-title" className="text-xl font-semibold text-gray-800">
              Resize Image{imageCount === 1 ? "" : "s"}
            </h2>
            <p className="mt-1 text-sm text-gray-500">
              Set the width; the height keeps the original aspect ratio.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isApplying}
            className="text-gray-400 transition-colors hover:text-gray-600 disabled:cursor-not-allowed disabled:opacity-50"
            aria-label="Close resize dialog"
          >
            ✕
          </button>
        </div>

        <label htmlFor="resize-width" className="mb-1 block text-sm font-medium text-gray-700">
          Width (px)
        </label>
        <div className="flex items-center gap-2">
          <input
            ref={inputRef}
            id="resize-width"
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_WIDTH}
            step={1}
            value={widthInput}
            onChange={(event) => setWidthInput(event.target.value)}
            disabled={isApplying}
            className="w-full rounded-md border border-gray-300 px-3 py-2 text-gray-800 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:cursor-not-allowed disabled:bg-gray-100"
          />
          <span className="text-sm text-gray-500">px</span>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {PRESETS.map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setWidthInput(String(preset))}
              disabled={isApplying}
              className="rounded-md border border-gray-200 bg-white px-3 py-1 text-sm text-gray-600 transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {preset}
            </button>
          ))}
        </div>

        <div className="mt-4 min-h-5 text-sm text-gray-600">
          {!isValid ? (
            <span className="text-red-600">Enter a width between 1 and {MAX_WIDTH} px.</span>
          ) : dimensions ? (
            <>
              Output: <span className="font-medium text-gray-800">{dimensions.width} × {dimensions.height} px</span>
              {dimensions.clamped && (
                <span className="text-gray-500"> (capped so the longest side is {MAX_WIDTH} px)</span>
              )}
            </>
          ) : (
            <span>Each image is scaled proportionally.</span>
          )}
        </div>

        {imageCount > 1 && (
          <p className="mt-1 text-xs text-gray-500">
            Applies to {imageCount} queued images; each keeps its own aspect ratio.
          </p>
        )}

        <div className="mt-6 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isApplying}
            className="rounded-md bg-gray-100 px-4 py-2 text-gray-700 transition-colors hover:bg-gray-200 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!isValid || isApplying}
            className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-500"
          >
            {isApplying && (
              <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent" />
            )}
            {isApplying ? "Resizing..." : "Apply"}
          </button>
        </div>
      </form>
    </div>
  );
}
