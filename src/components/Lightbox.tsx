import React, { useCallback, useEffect, useRef, useState } from "react";

interface LightboxProps {
  src: string;
  alt: string;
  caption?: string;
  isOpen: boolean;
  onClose: () => void;
}

interface ViewState {
  scale: number;
  x: number;
  y: number;
}

interface Size {
  width: number;
  height: number;
}

const MAX_SCALE = 5;
const BUTTON_ZOOM_FACTOR = 1.5;
const WHEEL_ZOOM_FACTOR = 1.25;
const DRAG_THRESHOLD = 3;
const CHECKER_SIZE = 20;
const DEFAULT_VIEW: ViewState = { scale: 1, x: 0, y: 0 };

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export function Lightbox({ src, alt, caption, isOpen, onClose }: LightboxProps) {
  const [view, setView] = useState<ViewState>(DEFAULT_VIEW);
  const [imageSize, setImageSize] = useState<Size>({ width: 0, height: 0 });
  const [stageSize, setStageSize] = useState<Size>({ width: 0, height: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const didDragRef = useRef(false);
  const lastWheelTimeRef = useRef(0);

  const fitScale =
    imageSize.width > 0 && stageSize.width > 0 && stageSize.height > 0
      ? Math.min(
          1,
          stageSize.width / imageSize.width,
          stageSize.height / imageSize.height
        )
      : 1;

  const computeBounds = useCallback(
    (scale: number) => {
      if (!imageSize.width || !stageSize.width || !stageSize.height) {
        return { maxX: 0, maxY: 0 };
      }

      return {
        maxX: Math.max(0, (imageSize.width * scale - stageSize.width) / 2),
        maxY: Math.max(0, (imageSize.height * scale - stageSize.height) / 2),
      };
    },
    [imageSize, stageSize]
  );

  const clampView = useCallback(
    (next: ViewState): ViewState => {
      const scale = clamp(next.scale, fitScale, MAX_SCALE);
      const { maxX, maxY } = computeBounds(scale);

      return {
        scale,
        x: clamp(next.x, -maxX, maxX),
        y: clamp(next.y, -maxY, maxY),
      };
    },
    [computeBounds, fitScale]
  );

  const zoomBy = useCallback(
    (factor: number) => {
      setView((current) => {
        const scale = clamp(current.scale * factor, fitScale, MAX_SCALE);
        const ratio = scale / current.scale;

        return clampView({
          scale,
          x: current.x * ratio,
          y: current.y * ratio,
        });
      });
    },
    [clampView, fitScale]
  );

  const fitView = useCallback(() => {
    setView({ scale: fitScale, x: 0, y: 0 });
    setIsDragging(false);
    dragRef.current = null;
  }, [fitScale]);

  useEffect(() => {
    if (!isOpen) return;

    setView(DEFAULT_VIEW);
    setIsDragging(false);
    dragRef.current = null;
    didDragRef.current = false;
    setImageSize({ width: 0, height: 0 });
  }, [isOpen, src]);

  useEffect(() => {
    if (!isOpen) return;

    previouslyFocusedRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
      previouslyFocusedRef.current?.focus();
    };
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;

    const stage = stageRef.current;
    if (!stage) return;

    const measure = () => {
      const width = stage.clientWidth;
      const height = stage.clientHeight;
      setStageSize((previous) =>
        previous.width === width && previous.height === height
          ? previous
          : { width, height }
      );
    };

    measure();

    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }

    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !imageSize.width || !stageSize.width) return;

    setView((current) => {
      const next = clampView(current);
      return next.scale === current.scale &&
        next.x === current.x &&
        next.y === current.y
        ? current
        : next;
    });
  }, [clampView, imageSize, isOpen, stageSize]);

  useEffect(() => {
    if (!isOpen) return;

    const overlay = overlayRef.current;
    if (!overlay) return;

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();

      const now = performance.now();
      if (now - lastWheelTimeRef.current < 80) return;
      lastWheelTimeRef.current = now;

      zoomBy(
        event.deltaY < 0 ? WHEEL_ZOOM_FACTOR : 1 / WHEEL_ZOOM_FACTOR
      );
    };

    overlay.addEventListener("wheel", handleWheel, { passive: false });
    return () => overlay.removeEventListener("wheel", handleWheel);
  }, [isOpen, zoomBy]);

  const handleImageLoad = (event: React.SyntheticEvent<HTMLImageElement>) => {
    const image = event.currentTarget;
    if (!image.naturalWidth || !image.naturalHeight) return;

    setImageSize({
      width: image.naturalWidth,
      height: image.naturalHeight,
    });
  };

  const canPan =
    imageSize.width > 0 &&
    stageSize.width > 0 &&
    (imageSize.width * view.scale > stageSize.width + 0.5 ||
      imageSize.height * view.scale > stageSize.height + 0.5);

  const handleOverlayClick = () => {
    if (didDragRef.current) {
      didDragRef.current = false;
      return;
    }

    onClose();
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLImageElement>) => {
    if (!canPan) return;

    event.preventDefault();
    event.stopPropagation();
    didDragRef.current = false;

    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Pointer capture is an enhancement; the drag still works without it.
    }

    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: view.x,
      originY: view.y,
      moved: false,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLImageElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    event.preventDefault();

    const deltaX = event.clientX - drag.startX;
    const deltaY = event.clientY - drag.startY;

    if (!drag.moved) {
      if (Math.hypot(deltaX, deltaY) < DRAG_THRESHOLD) return;
      drag.moved = true;
      didDragRef.current = true;
    }

    setView((current) =>
      clampView({
        ...current,
        x: drag.originX + deltaX,
        y: drag.originY + deltaY,
      })
    );
  };

  const handlePointerEnd = (event: React.PointerEvent<HTMLImageElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    dragRef.current = null;
    setIsDragging(false);

    if (event.type === "pointercancel") {
      didDragRef.current = false;
    }

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const handleImageClick = (event: React.MouseEvent<HTMLImageElement>) => {
    event.stopPropagation();
    didDragRef.current = false;
  };

  if (!isOpen || !src) return null;

  const percent = Math.round(view.scale * 100);
  const canZoomOut = view.scale > fitScale + 0.001;
  const canZoomIn = view.scale < MAX_SCALE - 0.001;
  const isAtFit =
    Math.abs(view.scale - fitScale) < 0.001 &&
    Math.abs(view.x) < 0.5 &&
    Math.abs(view.y) < 0.5;

  return (
    <div
      ref={overlayRef}
      className="fixed inset-0 z-[100] overflow-hidden bg-black/90"
      role="dialog"
      aria-modal="true"
      aria-label={caption || alt}
      onClick={handleOverlayClick}
    >
      <button
        ref={closeButtonRef}
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onClose();
        }}
        className="absolute right-4 top-4 z-20 flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-white sm:right-6 sm:top-6"
        aria-label="Close preview"
        title="Close preview"
      >
        <svg
          className="h-5 w-5"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
          aria-hidden="true"
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
            d="M6 18L18 6M6 6l12 12"
          />
        </svg>
      </button>

      {caption && (
        <p
          className="pointer-events-none absolute left-4 top-5 z-20 max-w-[calc(100%_-_5rem)] truncate text-sm text-white/70 sm:left-6"
          title={caption}
        >
          {caption}
        </p>
      )}

      <div className="absolute inset-0 p-4 pt-16 sm:p-10 sm:pt-16">
        <div
          ref={stageRef}
          className="relative h-full w-full overflow-hidden"
        >
          <div
            className="pointer-events-none absolute left-1/2 top-1/2"
            style={{
              width: imageSize.width || undefined,
              height: imageSize.height || undefined,
              transform: "translate(-50%, -50%)",
            }}
          >
            <img
              ref={imageRef}
              src={src}
              alt={alt}
              onLoad={handleImageLoad}
              draggable={false}
              className={`bg-checkered pointer-events-auto block h-full w-full select-none rounded-lg object-contain shadow-2xl ${
                canPan
                  ? isDragging
                    ? "cursor-grabbing"
                    : "cursor-grab"
                  : "cursor-default"
              }`}
              style={
                {
                  transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`,
                  transformOrigin: "center",
                  transition: isDragging ? "none" : "transform 120ms ease-out",
                  touchAction: canPan ? "none" : "auto",
                  willChange: "transform",
                  opacity: imageSize.width > 0 ? 1 : 0,
                  "--checker-size": `${CHECKER_SIZE / view.scale}px`,
                } as React.CSSProperties
              }
              onClick={handleImageClick}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerEnd}
              onPointerCancel={handlePointerEnd}
              onDragStart={(event) => event.preventDefault()}
            />
          </div>
        </div>
      </div>

      <div
        className="absolute bottom-12 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-full bg-black/60 p-1 text-white shadow-lg backdrop-blur-sm"
        onClick={(event) => event.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => zoomBy(1 / BUTTON_ZOOM_FACTOR)}
          disabled={!canZoomOut}
          className="flex h-8 w-8 items-center justify-center rounded-full text-lg leading-none transition-colors hover:bg-white/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:cursor-not-allowed disabled:opacity-40"
          aria-label="Zoom out"
          title="Zoom out"
        >
          −
        </button>
        <span
          className="min-w-14 rounded-full px-2 py-1 text-center text-xs tabular-nums"
          aria-live="polite"
        >
          {percent}%
        </span>
        <button
          type="button"
          onClick={() => zoomBy(BUTTON_ZOOM_FACTOR)}
          disabled={!canZoomIn}
          className="flex h-8 w-8 items-center justify-center rounded-full text-lg leading-none transition-colors hover:bg-white/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:cursor-not-allowed disabled:opacity-40"
          aria-label="Zoom in"
          title="Zoom in"
        >
          +
        </button>
        <span className="mx-1 h-5 w-px bg-white/20" aria-hidden="true" />
        <button
          type="button"
          onClick={fitView}
          disabled={isAtFit}
          className="rounded-full px-3 py-1 text-xs transition-colors hover:bg-white/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:cursor-not-allowed disabled:opacity-40"
          aria-label="Fit to window"
          title="Fit to window"
        >
          Fit
        </button>
      </div>

      <p className="pointer-events-none absolute bottom-4 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/40 px-3 py-1 text-xs text-white/60">
        {canPan
          ? "Drag to pan · Scroll to zoom · Esc to close"
          : "Scroll to zoom · Esc to close"}
      </p>
    </div>
  );
}
