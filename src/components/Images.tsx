import { useCallback, useEffect, useState } from "react";
import type { ImageFile } from "../App";
import { EditModal } from "./EditModal";
import { Lightbox } from "./Lightbox";

interface ImagesProps {
  images: ImageFile[];
  onDelete: (id: number) => void;
}

export function Images({ images, onDelete }: ImagesProps) {
  return (
    <div>
      <h2 className="hidden text-gray-800 text-xl font-semibold mb-4">Images: {images.length}</h2>
      <div className="gap-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {images.map((image) => {
          if(image.file.type.includes("video")) {
            return <Video video={image} key={image.id} />;
          } else {
            return <ImageSpot image={image} onDelete={onDelete} key={image.id} />;
          }
        })}
      </div>
    </div>
  );
}

function Video({ video }: { video: ImageFile }) {
  const url = URL.createObjectURL(video.file);
  return (
    <div className="bg-white rounded-lg shadow-md p-3">
      <video
        className="rounded-lg aspect-square object-cover"
        loop
        muted
        autoPlay
        src={url}
      ></video>
    </div>
  );
}

interface ImageSpotProps {
  image: ImageFile;
  onDelete: (id: number) => void;
}

function ImageSpot({ image, onDelete }: ImageSpotProps) {
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isLightboxOpen, setIsLightboxOpen] = useState(false);
  const [processedImageUrl, setProcessedImageUrl] = useState("");
  const [url, setUrl] = useState("");
  const [processedURL, setProcessedURL] = useState("");
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    setDimensions(null);
    const nextUrl = URL.createObjectURL(image.file);
    setUrl(nextUrl);
    return () => URL.revokeObjectURL(nextUrl);
  }, [image.file]);

  useEffect(() => {
    if (!image.processedFile) {
      setProcessedURL("");
      return;
    }

    const nextUrl = URL.createObjectURL(image.processedFile);
    setProcessedURL(nextUrl);
    return () => URL.revokeObjectURL(nextUrl);
  }, [image.processedFile]);

  const isProcessing = image.status === "processing";
  const isProcessed = Boolean(image.processedFile);
  const previewUrl = isProcessed ? processedImageUrl || processedURL || url : url;
  const previewAlt = isProcessed
    ? `Processed image ${image.file.name}`
    : `Original image ${image.file.name}`;
  const closeLightbox = useCallback(() => setIsLightboxOpen(false), []);

  const handleEditSave = (editedImageUrl: string) => {
    setProcessedImageUrl(editedImageUrl);
  };

  const updateDimensions = (image: HTMLImageElement) => {
    const { naturalWidth, naturalHeight } = image;
    if (!naturalWidth || !naturalHeight) return;
    setDimensions((previous) =>
      previous?.width === naturalWidth && previous?.height === naturalHeight
        ? previous
        : { width: naturalWidth, height: naturalHeight }
    );
  };

  return (
    <div className="bg-white rounded-lg shadow-md overflow-hidden">
      <div className="relative">
        <button
          type="button"
          onClick={() => setIsLightboxOpen(true)}
          disabled={isProcessing}
          aria-busy={isProcessing}
          className={`group relative block w-full overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 ${
            isProcessing ? "cursor-wait" : "cursor-zoom-in"
          }`}
          title={
            isProcessing
              ? "Processing image..."
              : isProcessed
                ? "Click to enlarge"
                : "Click to preview original"
          }
          aria-label={
            isProcessing ? `Processing image ${image.file.name}` : previewAlt
          }
        >
          {isProcessing ? (
            <div className="relative">
              <img
                className="w-full aspect-square object-cover opacity-50 transition-opacity duration-200"
                src={url}
                alt={`Processing image ${image.id}`}
              />
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="bg-black bg-opacity-50 px-4 py-2 rounded-lg">
                  <div className="inline-block animate-spin rounded-full h-4 w-4 border-t-2 border-b-2 border-white mr-2"></div>
                  <span className="text-white font-medium">Processing...</span>
                </div>
              </div>
            </div>
          ) : isProcessed ? (
            <div className="relative w-full aspect-square bg-checkered">
              <img
                className="w-full h-full object-cover transition-opacity duration-200"
                src={processedImageUrl || processedURL}
                alt={`Processed image ${image.id}`}
                onLoad={(event) => updateDimensions(event.currentTarget)}
              />
              <span className="pointer-events-none absolute left-2 top-2 whitespace-nowrap rounded-full bg-black/55 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-sm">
                {dimensions
                  ? `Done · ${dimensions.width} × ${dimensions.height}`
                  : "Done"}
              </span>
            </div>
          ) : (
            <div className="relative w-full aspect-square">
              <img
                className="w-full h-full object-cover transition-opacity duration-200"
                src={url}
                alt={`Original image ${image.id}`}
                onLoad={(event) => updateDimensions(event.currentTarget)}
              />
              <span
                className={`pointer-events-none absolute left-2 top-2 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium text-white ${
                  image.status === "error" ? "bg-red-600/90" : "bg-black/55 backdrop-blur-sm"
                }`}
              >
                {image.status === "error"
                  ? "Processing failed"
                  : dimensions
                    ? `Ready · ${dimensions.width} × ${dimensions.height}`
                    : "Ready"}
              </span>
            </div>
          )}
          {!isProcessing && (
            <span className="pointer-events-none absolute bottom-2 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-black/50 text-white shadow-sm backdrop-blur-sm opacity-80 transition-opacity duration-200 group-hover:opacity-100">
              <svg
                className="h-4 w-4"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
                aria-hidden="true"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="2"
                  d="M21 21l-4.35-4.35m1.6-5.4a7 7 0 11-14 0 7 7 0 0114 0zM11 8v6m-3-3h6"
                />
              </svg>
            </span>
          )}
        </button>
      </div>

      {!isProcessing && (
        <div className="p-3 border-t border-gray-100">
          <div className="flex justify-center gap-2">
            <button
              onClick={() => onDelete(image.id)}
              className="flex items-center gap-1 px-3 py-1.5 bg-white border border-gray-200 rounded-md hover:bg-gray-50 transition-colors"
              title="Delete"
            >
              <svg className="w-4 h-4 text-red-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
              </svg>
              <span className="text-sm text-gray-700">Delete</span>
            </button>
            {isProcessed && (
              <>
                <button
                  onClick={() => setIsEditModalOpen(true)}
                  className="flex items-center gap-1 px-3 py-1.5 bg-white border border-gray-200 rounded-md hover:bg-gray-50 transition-colors"
                  title="Edit"
                >
                  <svg className="w-4 h-4 text-blue-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                  </svg>
                  <span className="text-sm text-gray-700">Edit</span>
                </button>
                <a
                  href={processedImageUrl || processedURL}
                  download={`processed-${image.id}.png`}
                  className="flex items-center gap-1 px-3 py-1.5 bg-white border border-gray-200 rounded-md hover:bg-gray-50 transition-colors"
                  title="Download"
                >
                  <svg className="w-4 h-4 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                  </svg>
                  <span className="text-sm text-gray-700">Download</span>
                </a>
              </>
            )}
          </div>
        </div>
      )}

      <EditModal
        image={image}
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        onSave={handleEditSave}
      />

      <Lightbox
        src={previewUrl}
        alt={previewAlt}
        caption={image.file.name}
        isOpen={isLightboxOpen}
        onClose={closeLightbox}
      />
    </div>
  );
}
