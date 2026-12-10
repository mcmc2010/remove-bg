import React, { useState, useCallback, useEffect, useRef } from "react";
import { useDropzone } from "react-dropzone";
import { Images } from "./components/Images";
import { ResizeDialog } from "./components/ResizeDialog";
import { processImages, initializeModel, getModelInfo, detectHighQualitySupport } from "../lib/process";
import type { ModelId } from "../lib/process";
import { getImageSize, resizeImageFile, type ImageSize } from "../lib/resize";

interface AppError {
  message: string;
}

export type ImageStatus = "pending" | "processing" | "done" | "error";

export interface ImageFile {
  id: number;
  file: File;
  processedFile?: File;
  status?: ImageStatus;
}

// Sample images from Unsplash
const sampleImages = [
  "https://images.unsplash.com/photo-1601233749202-95d04d5b3c00?q=80&w=2938&auto=format&fit=crop&ixlib=rb-4.0.3",
  "https://images.unsplash.com/photo-1513013156887-d2bf241c8c82?q=80&w=2970&auto=format&fit=crop&ixlib=rb-4.0.3",
  "https://images.unsplash.com/photo-1643490745745-e8ca9a3a1c90?q=80&w=2874&auto=format&fit=crop&ixlib=rb-4.0.3",
  "https://images.unsplash.com/photo-1574158622682-e40e69881006?q=80&w=2333&auto=format&fit=crop&ixlib=rb-4.0.3"
];

// Check if the user is on mobile Safari
const isMobileSafari = () => {
  const ua = window.navigator.userAgent;
  const iOS = !!ua.match(/iPad/i) || !!ua.match(/iPhone/i);
  const webkit = !!ua.match(/WebKit/i);
  const iOSSafari = iOS && webkit && !ua.match(/CriOS/i) && !ua.match(/OPiOS/i) && !ua.match(/FxiOS/i);
  return iOSSafari && 'ontouchend' in document;
};

// The initialize helper may fall back to RMBG-1.4, so normalize the ID.
const toModelId = (id: string): ModelId => {
  if (id === 'Xenova/modnet') return 'Xenova/modnet';
  if (id === 'briaai/RMBG-2.0') return 'briaai/RMBG-2.0';
  return 'briaai/RMBG-1.4';
};

export default function App() {
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<AppError | null>(null);
  const [isWebGPU, setIsWebGPU] = useState(false);
  const [isIOS, setIsIOS] = useState(false);
  const [isHighQualitySupported, setIsHighQualitySupported] = useState(false);
  const [currentModel, setCurrentModel] = useState<ModelId>('briaai/RMBG-1.4');
  const [isModelSwitching, setIsModelSwitching] = useState(false);
  const [isModelReady, setIsModelReady] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingProgress, setProcessingProgress] = useState<{ done: number; total: number } | null>(null);
  const [isResizeOpen, setIsResizeOpen] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [resizeSourceSize, setResizeSourceSize] = useState<ImageSize | null>(null);
  const [images, setImages] = useState<ImageFile[]>([]);
  const nextImageId = useRef(0);

  useEffect(() => {
    if (isMobileSafari()) {
      window.location.href = 'https://bg-mobile.addy.ie';
      return;
    }

    // Only check iOS on load since that won't change
    const { isIOS: isIOSDevice, isWebGPUSupported } = getModelInfo();
    setIsIOS(isIOSDevice);
    setIsWebGPU(isWebGPUSupported);
    setIsLoading(false);

    // RMBG-2.0 needs WebGPU + local fp16 weights; probe once on mount.
    let cancelled = false;
    detectHighQualitySupport().then((supported) => {
      if (!cancelled) {
        setIsHighQualitySupported(supported);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const handleModelChange = async (event: React.ChangeEvent<HTMLSelectElement>) => {
    if (isProcessing) {
      return;
    }
    const newModel = event.target.value as ModelId;
    setIsModelSwitching(true);
    setError(null);
    try {
      const initialized = await initializeModel(newModel);
      if (!initialized) {
        throw new Error("Failed to initialize new model");
      }
      // The requested model may have fallen back to RMBG-1.4.
      const { currentModelId, isWebGPUSupported, isHighQualitySupported: highQuality } = getModelInfo();
      setCurrentModel(toModelId(currentModelId));
      setIsWebGPU(isWebGPUSupported);
      setIsHighQualitySupported(highQuality);
      setIsModelReady(true);
    } catch (err) {
      // Keep the UI in sync with whichever model is actually loaded.
      const info = getModelInfo();
      setCurrentModel(toModelId(info.currentModelId));
      setIsModelReady(info.hasModel);
      setError({
        message: err instanceof Error ? err.message : "Failed to switch models"
      });
    } finally {
      setIsModelSwitching(false);
    }
  };

  // Adding files only queues them. Processing starts when the user clicks
  // the "Remove Background" button.
  const addFiles = useCallback((acceptedFiles: File[]) => {
    if (acceptedFiles.length === 0) {
      return;
    }
    const newImages = acceptedFiles.map((file) => ({
      id: Date.now() + nextImageId.current++,
      file,
      processedFile: undefined,
      status: "pending" as const,
    }));
    setImages(prev => [...prev, ...newImages]);
    setError(null);
  }, []);

  const pendingImages = images.filter(
    (image) => !image.file.type.includes("video") && !image.processedFile
  );

  const canResize =
    pendingImages.length > 0 && !isProcessing && !isLoading && !isModelSwitching && !isResizing;

  const handleOpenResize = async () => {
    if (!canResize) return;

    const first = pendingImages[0];
    let size: ImageSize | null = null;
    try {
      size = await getImageSize(first.file);
    } catch (err) {
      console.error("Failed to read image dimensions:", err);
    }

    setResizeSourceSize(size);
    setIsResizeOpen(true);
  };

  const handleApplyResize = async (width: number) => {
    if (isResizing || pendingImages.length === 0) return;

    setIsResizing(true);
    setError(null);

    // Snapshot the queue: each image is resized independently and keeps its id.
    const targets = pendingImages;
    let failed = 0;

    for (const image of targets) {
      try {
        const resized = await resizeImageFile(image.file, width);
        setImages(prev => prev.map(img =>
          img.id === image.id
            ? { ...img, file: resized.file, processedFile: undefined, status: "pending" }
            : img
        ));
      } catch (err) {
        console.error("Failed to resize image:", image.file.name, err);
        failed += 1;
      }
    }

    setIsResizing(false);
    setIsResizeOpen(false);

    if (failed > 0) {
      setError({
        message: failed === 1
          ? "Failed to resize 1 image."
          : `Failed to resize ${failed} images.`
      });
    }
  };

  const handleProcess = async () => {
    if (isProcessing || pendingImages.length === 0) {
      return;
    }

    setError(null);

    if (!isModelReady) {
      setIsLoading(true);
      try {
        const initialized = await initializeModel(currentModel);
        if (!initialized) {
          throw new Error("Failed to initialize background removal model");
        }
        const { currentModelId, isWebGPUSupported, isHighQualitySupported: highQuality } = getModelInfo();
        setCurrentModel(toModelId(currentModelId));
        setIsWebGPU(isWebGPUSupported);
        setIsHighQualitySupported(highQuality);
        setIsModelReady(true);
      } catch (err) {
        const info = getModelInfo();
        setCurrentModel(toModelId(info.currentModelId));
        setIsModelReady(info.hasModel);
        setError({
          message: err instanceof Error ? err.message : "An unknown error occurred"
        });
        setIsLoading(false);
        return;
      }
      setIsLoading(false);
    }

    setIsProcessing(true);
    setProcessingProgress({ done: 0, total: pendingImages.length });

    for (let i = 0; i < pendingImages.length; i++) {
      const image = pendingImages[i];
      setImages(prev => prev.map(img =>
        img.id === image.id ? { ...img, status: "processing" as const } : img
      ));

      try {
        const result = await processImages([image.file]);
        if (result && result.length > 0) {
          setImages(prev => prev.map(img =>
            img.id === image.id
              ? { ...img, processedFile: result[0], status: "done" as const }
              : img
          ));
        } else {
          setImages(prev => prev.map(img =>
            img.id === image.id ? { ...img, status: "error" as const } : img
          ));
        }
      } catch (error) {
        console.error('Error processing image:', error);
        setImages(prev => prev.map(img =>
          img.id === image.id ? { ...img, status: "error" as const } : img
        ));
      }

      setProcessingProgress({ done: i + 1, total: pendingImages.length });
    }

    setIsProcessing(false);
    setProcessingProgress(null);
  };


  const handlePaste = async (event: React.ClipboardEvent) => {
    const clipboardItems = event.clipboardData.items;
    const imageFiles: File[] = [];
    for (const item of clipboardItems) {
      if (item.type.startsWith("image")) {
        const file = item.getAsFile();
        if (file) {
          imageFiles.push(file);
        }
      }
    }
    if (imageFiles.length > 0) {
      addFiles(imageFiles);
    }
  };  

  const handleSampleImageClick = async (url: string) => {
    try {
      const response = await fetch(url);
      const blob = await response.blob();
      const file = new File([blob], 'sample-image.jpg', { type: 'image/jpeg' });
      addFiles([file]);
    } catch (error) {
      console.error('Error loading sample image:', error);
    }
  };

  const {
    getRootProps,
    getInputProps,
    isDragActive,
    isDragAccept,
    isDragReject,
  } = useDropzone({
    onDrop: addFiles,
    accept: {
      "image/*": [".jpeg", ".jpg", ".png", ".mp4"],
    },
    disabled: isLoading || isModelSwitching,
  });

  // Remove the full screen error and loading states

  return (
    <div className="min-h-screen bg-gray-50" onPaste={handlePaste}>
      <nav className="bg-white shadow-sm">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex items-center justify-between">
            <h1 className="text-2xl font-bold text-gray-800">
              RMBG
            </h1>
            {!isIOS && (
              <div className="flex items-center gap-4">
                <span className="text-gray-600">Model:</span>
                <select
                  value={currentModel}
                  onChange={handleModelChange}
                  className="bg-white border border-gray-300 rounded-md px-3 py-1 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:cursor-not-allowed disabled:opacity-60"
                  disabled={isLoading || isModelSwitching || isProcessing}
                  title={
                    isWebGPU
                      ? undefined
                      : "WebGPU is not available in this browser"
                  }
                >
                  <option value="briaai/RMBG-1.4">RMBG-1.4 (Cross-browser)</option>
                  <option
                    value="briaai/RMBG-2.0"
                    disabled={!isWebGPU || !isHighQualitySupported}
                    title={
                      !isWebGPU
                        ? "RMBG-2.0 requires WebGPU with fp16 support"
                        : !isHighQualitySupported
                          ? "RMBG-2.0 weights are not installed. Run: python3 scripts/download_models.py --model briaai/RMBG-2.0"
                          : "Experimental: higher quality edges, but needs a large amount of GPU/WASM memory and may fail on some devices"
                    }
                  >
                    {!isWebGPU
                      ? "RMBG-2.0 (WebGPU - unavailable)"
                      : !isHighQualitySupported
                        ? "RMBG-2.0 (weights not installed)"
                        : "RMBG-2.0 (Experimental)"}
                  </option>
                  <option value="Xenova/modnet" disabled={!isWebGPU}>
                    MODNet (WebGPU{isWebGPU ? "" : " - unavailable"})
                  </option>
                </select>
              </div>
            )}
          </div>
          {isIOS && (
            <p className="text-sm text-gray-500 mt-2">
              Using optimized iOS background removal
            </p>
          )}
        </div>
      </nav>

      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className={`grid ${images.length === 0 ? 'grid-cols-2 gap-8' : 'grid-cols-1'}`}>
          {images.length === 0 && (
            <div className="flex flex-col justify-center items-start">
              <h2 className="text-3xl font-bold text-gray-800 mb-4">
                Image Editor
              </h2>
              <p className="text-lg text-gray-600 mb-4">
                * Remove image backgrounds instantly with AI. No sign-up required.
              </p>
              <p className="text-lg text-gray-600 mb-4">
                * 100% Automatically and Free
              </p>
              <p className="text-gray-500">
                Add your images to the queue, then click Remove Background. Perfect for professional photos, product images, and more.
              </p>
              <p className="text-sm text-gray-300 mt-4">
                Built with love by Addy Osmani using Transformers.js
              </p>
            </div>
          )}
          
          <div className={images.length === 0 ? '' : 'w-full'}>
            <div
              {...getRootProps()}
              className={`p-8 mb-8 border-2 border-dashed rounded-lg text-center cursor-pointer transition-colors duration-300 ease-in-out bg-white
                ${isDragAccept ? "border-green-500 bg-green-50" : ""}
                ${isDragReject ? "border-red-500 bg-red-50" : ""}
                ${isDragActive ? "border-blue-500 bg-blue-50" : "border-gray-300 hover:border-blue-500 hover:bg-blue-50"}
                ${isLoading || isModelSwitching ? "cursor-not-allowed" : ""}
              `}
            >
              <input {...getInputProps()} className="hidden" disabled={isLoading || isModelSwitching} />
              <div className="flex flex-col items-center gap-2">
                {isLoading || isModelSwitching ? (
                  <>
                    <div className="inline-block animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-600 mb-2"></div>
                    <p className="text-lg text-gray-600">
                      {isModelSwitching ? 'Switching models...' : 'Loading background removal model...'}
                    </p>
                  </>
                ) : error ? (
                  <>
                    <svg className="w-12 h-12 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                    </svg>
                    <p className="text-lg text-red-600 font-medium mb-2">{error.message}</p>
                    {currentModel === 'Xenova/modnet' && (
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleModelChange({ target: { value: 'briaai/RMBG-1.4' }} as any);
                        }}
                        className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors"
                      >
                        Switch to Cross-browser Version
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <svg className="w-12 h-12 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                    </svg>
                    <p className="text-lg text-gray-600">
                      {isDragActive
                        ? "Drop the images here..."
                        : "Drag and drop images here"}
                    </p>
                    <p className="text-sm text-gray-500">or click to select files</p>
                    <p className="text-xs text-gray-400">
                      Images are queued until you resize them or remove the background.
                    </p>
                  </>
                )}
              </div>
            </div>

            {images.length > 0 && (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-8 px-1">
                <p className="text-sm text-gray-600">
                  {pendingImages.length > 0
                    ? `${pendingImages.length} image${pendingImages.length === 1 ? "" : "s"} in the queue`
                    : "All images processed"}
                </p>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <button
                    type="button"
                    onClick={handleOpenResize}
                    disabled={!canResize}
                    className="inline-flex items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-5 py-3 font-semibold text-gray-700 shadow-sm transition-colors hover:bg-gray-50 disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-400"
                  >
                    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M4 9V5a1 1 0 011-1h4M15 4h4a1 1 0 011 1v4M20 15v4a1 1 0 01-1 1h-4M9 20H5a1 1 0 01-1-1v-4" />
                    </svg>
                    Resize
                  </button>
                  <button
                    type="button"
                    onClick={handleProcess}
                    disabled={isProcessing || isLoading || isModelSwitching || isResizing || pendingImages.length === 0}
                    className="inline-flex items-center justify-center gap-2 rounded-lg bg-blue-600 px-6 py-3 font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-200 disabled:text-gray-500"
                  >
                  {isProcessing ? (
                    <>
                      <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent"></span>
                      Processing
                      {processingProgress
                        ? ` ${processingProgress.done + 1} / ${processingProgress.total}`
                        : ""}
                      ...
                    </>
                  ) : (
                    <>
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z" />
                      </svg>
                      Remove Background
                      {pendingImages.length > 0 ? ` (${pendingImages.length})` : ""}
                    </>
                  )}
                  </button>
                </div>
              </div>
            )}

            {images.length === 0 && (
              <div className="bg-white rounded-lg p-6 shadow-sm">
                <h3 className="text-xl text-gray-700 font-semibold mb-4">No image? Try one of these:</h3>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                  {sampleImages.map((url, index) => (
                    <button
                      key={index}
                      onClick={() => handleSampleImageClick(url)}
                      className="relative aspect-square overflow-hidden rounded-lg hover:opacity-90 transition-opacity focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <img
                        src={url}
                        alt={`Sample ${index + 1}`}
                        className="w-full h-full object-cover"
                      />
                    </button>
                  ))}
                </div>
                <p className="text-sm text-gray-500 mt-4">
                  All images are processed locally on your device and are not uploaded to any server.
                </p>
              </div>
            )}

            <Images images={images} onDelete={(id) => setImages(prev => prev.filter(img => img.id !== id))} />
          </div>
        </div>
      </main>

      <ResizeDialog
        isOpen={isResizeOpen}
        imageCount={pendingImages.length}
        sourceSize={resizeSourceSize}
        defaultWidth={resizeSourceSize ? Math.min(resizeSourceSize.width, 4096) : 1024}
        isApplying={isResizing}
        onClose={() => {
          if (!isResizing) setIsResizeOpen(false);
        }}
        onApply={handleApplyResize}
      />
    </div>
  );
}
