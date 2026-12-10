import React, { useState, useCallback, useEffect, useRef } from "react";
import { useDropzone } from "react-dropzone";
import { Images } from "./components/Images";
import { ResizeDialog } from "./components/ResizeDialog";
import {
  fetchServerHealth,
  removeBackgroundOnServer,
  resizeImageOnServer,
  type ServerModel,
} from "../lib/api";
import { getImageSize, type ImageSize } from "../lib/resize";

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

const KERNEL_LABELS: Record<string, string> = {
  nearest: "Nearest",
  linear: "Linear",
  cubic: "Bicubic",
  mitchell: "Mitchell",
  lanczos2: "Lanczos2",
  lanczos3: "Lanczos3",
};

const kernelLabel = (kernel: string) => KERNEL_LABELS[kernel] ?? kernel;

export default function App() {
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<AppError | null>(null);
  const [currentModel, setCurrentModel] = useState("");
  const [serverModels, setServerModels] = useState<ServerModel[]>([]);
  const [resizeKernel, setResizeKernel] = useState("");
  const [defaultResizeKernel, setDefaultResizeKernel] = useState("cubic");
  const [isProcessing, setIsProcessing] = useState(false);
  const [processingProgress, setProcessingProgress] = useState<{ done: number; total: number } | null>(null);
  const [isResizeOpen, setIsResizeOpen] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [resizeSourceSize, setResizeSourceSize] = useState<ImageSize | null>(null);
  const [images, setImages] = useState<ImageFile[]>([]);
  const nextImageId = useRef(0);

  const loadServer = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      const health = await fetchServerHealth();
      const available = health.models.filter((model) => model.available);

      setServerModels(health.models);
      setDefaultResizeKernel(health.resize?.defaultKernel ?? "cubic");
      setCurrentModel((previous) => {
        if (available.some((model) => model.id === previous)) {
          return previous;
        }
        return (
          available.find((model) => model.id === "briaai/RMBG-1.4")?.id ??
          available[0]?.id ??
          ""
        );
      });

      if (available.length === 0) {
        setError({ message: "No models are installed on the server." });
      }
    } catch (err) {
      setServerModels([]);
      setError({
        message:
          err instanceof Error
            ? err.message
            : "Cannot reach the local server. Start it with `npm run server`.",
      });
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadServer();
  }, [loadServer]);

  const handleModelChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    if (isProcessing) return;
    setCurrentModel(event.target.value);
    setError(null);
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
    pendingImages.length > 0 && !isProcessing && !isLoading && !isResizing;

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
        const resized = await resizeImageOnServer(
          image.file,
          width,
          resizeKernel || undefined
        );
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

    if (!currentModel) {
      setError({ message: "Select a model before processing." });
      return;
    }

    setError(null);
    setIsProcessing(true);
    setProcessingProgress({ done: 0, total: pendingImages.length });

    for (let i = 0; i < pendingImages.length; i++) {
      const image = pendingImages[i];
      setImages(prev => prev.map(img =>
        img.id === image.id ? { ...img, status: "processing" as const } : img
      ));

      try {
        const result = await removeBackgroundOnServer(image.file, currentModel);
        setImages(prev => prev.map(img =>
          img.id === image.id
            ? { ...img, processedFile: result, status: "done" as const }
            : img
        ));
      } catch (err) {
        console.error("Error processing image:", err);
        setError({
          message: err instanceof Error ? err.message : "Failed to process the image."
        });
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
    disabled: isLoading,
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
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-2">
                <span className="text-gray-600">Model:</span>
                <select
                  value={currentModel}
                  onChange={handleModelChange}
                  className="bg-white border border-gray-300 rounded-md px-3 py-1 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:cursor-not-allowed disabled:opacity-60"
                  disabled={isLoading || isProcessing}
                >
                  {serverModels.length === 0 ? (
                    <option value="">No models available</option>
                  ) : (
                    <>
                      {!currentModel && <option value="">Select a model</option>}
                      {serverModels.map((model) => (
                        <option
                          key={model.id}
                          value={model.id}
                          disabled={!model.available}
                          title={model.description}
                        >
                          {model.label}
                          {model.available ? "" : " (not installed)"}
                        </option>
                      ))}
                    </>
                  )}
                </select>
              </div>

              <div className="flex items-center gap-2">
                <span className="text-gray-600">Resize:</span>
                <select
                  value={resizeKernel}
                  onChange={(event) => setResizeKernel(event.target.value)}
                  className="bg-white border border-gray-300 rounded-md px-3 py-1 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:cursor-not-allowed disabled:opacity-60"
                  disabled={isLoading || isResizing}
                  title="Resampling kernel used by the server for Resize"
                >
                  <option value="">Default ({kernelLabel(defaultResizeKernel)})</option>
                  <option value="lanczos3" disabled={defaultResizeKernel === "lanczos3"}>
                    Lanczos3
                  </option>
                </select>
              </div>
            </div>
          </div>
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
                Add your images to the queue, then click Remove Background. All processing runs on your local server; images never leave your network.
              </p>
              <p className="text-sm text-gray-300 mt-4">
                Runs locally with Koa + ONNX Runtime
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
                ${isLoading ? "cursor-not-allowed" : ""}
              `}
            >
              <input {...getInputProps()} className="hidden" disabled={isLoading} />
              <div className="flex flex-col items-center gap-2">
                {isLoading ? (
                  <>
                    <div className="inline-block animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-600 mb-2"></div>
                    <p className="text-lg text-gray-600">
                      Connecting to the local server...
                    </p>
                  </>
                ) : error ? (
                  <>
                    <svg className="w-12 h-12 text-red-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                    </svg>
                    <p className="text-lg text-red-600 font-medium mb-2">{error.message}</p>
                    <button
                      onClick={(event) => {
                        event.stopPropagation();
                        void loadServer();
                      }}
                      className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 transition-colors"
                    >
                      Retry connection
                    </button>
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
                    disabled={isProcessing || isLoading || isResizing || pendingImages.length === 0 || !currentModel}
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
