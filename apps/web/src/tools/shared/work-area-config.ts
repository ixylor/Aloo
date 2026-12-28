const actions: Record<string, string> = {
  "adjust-image": "Save the adjustments", "blur-background": "Blur the background",
  "collage-maker": "Make the collage", "compress-image": "Compress to 100 KB",
  "convert-image": "Convert to JPG", "crop-image": "Crop", "favicon-maker": "Make the icons",
  "hide-details": "Hide the details", "increase-image-size": "Make the file bigger",
  "join-files": "Join the files", "join-images": "Join the pictures", "joint-photo": "Make the photo",
  "meme-maker": "Make the meme", "photo-dpi": "Change the DPI", "photo-for-forms": "Make the photo",
  "remove-background": "Remove the background", "remove-exif": "Remove the details",
  "resize-image": "Resize", "rotate-flip-image": "Turn the photo", "round-image": "Shape the photo",
  "scan-to-pdf": "Make the PDF", "signature-cleaner": "Clean the signature", "social-size": "Make the photo",
  "split-file": "Split the file", "split-image": "Split the picture", "watermark-image": "Add the watermark",
};

/** What to do before the action button wakes up, where adding a file is not enough. */
const waits: Record<string, string> = {
  "adjust-image": "Move a slider first.", "blur-background": "Press Find the person first.",
  "meme-maker": "Write your words first.", "rotate-flip-image": "Choose how to turn the photo first.",
  "watermark-image": "Write the text or choose a picture first.",
};

const existing = [
  "compress-pdf", "crop-pdf", "flatten-pdf", "images-to-pdf", "merge-pdf", "ocr-pdf",
  "organize-pdf", "page-numbers-pdf", "pdf-extract-images", "pdf-remove-details", "pdf-to-images",
  "pdf-to-word", "pdf-to-excel", "pdf-to-powerpoint", "pdf-to-text", "image-to-text", "protect-pdf", "redact-pdf", "repair-pdf",
  "rotate-pdf", "sign-pdf", "split-pdf", "unlock-pdf", "watermark-pdf", "pages-per-sheet", "video-to-gif",
];

const editors: Record<string, string> = {
  "adjust-image": "#adjust-preview", "collage-maker": "#collage-layout-preview, #collage-people", "crop-image": ".crop-preview", "crop-pdf": "#crop-stage",
  "hide-details": "#picture-stage", "joint-photo": ".joint-slots", "meme-maker": "#meme-preview", "organize-pdf": "#organize-editor", "redact-pdf": ".page-turn, .page-stage", "sign-pdf": ".page-turn, .page-stage", "join-images": "#join-people", "photo-for-forms": "#photo-crop",
  "remove-background": "#bg-editor", "round-image": "#shape-crop .crop-preview", "scan-to-pdf": "#scan-pages",
  "social-size": "#social-crop .crop-preview", "watermark-image": "#watermark-preview",
};

const next: Record<string, string[]> = {
  "photo-for-forms": ["compress-image", "images-to-pdf", "convert-image"],
  "compress-image": ["photo-for-forms", "images-to-pdf", "resize-image"],
  "resize-image": ["compress-image", "convert-image", "photo-for-forms"],
  "convert-image": ["compress-image", "resize-image", "images-to-pdf"],
  "images-to-pdf": ["compress-pdf", "merge-pdf", "protect-pdf"],
  "remove-background": ["photo-for-forms", "compress-image", "images-to-pdf"],
  "crop-image": ["photo-for-forms", "compress-image", "print-photos"],
  "scan-to-pdf": ["compress-pdf", "merge-pdf", "ocr-pdf"],
  "compress-pdf": ["merge-pdf", "split-pdf", "protect-pdf"],
  "merge-pdf": ["compress-pdf", "split-pdf", "protect-pdf"],
  "split-pdf": ["compress-pdf", "merge-pdf", "pdf-to-word"],
  "organize-pdf": ["compress-pdf", "page-numbers-pdf", "merge-pdf"],
  "unlock-pdf": ["id-card-print", "compress-pdf", "merge-pdf"],
  "sign-pdf": ["compress-pdf", "protect-pdf", "merge-pdf"],
  "watermark-pdf": ["protect-pdf", "compress-pdf", "page-numbers-pdf"],
};

export function workArea(id: string) {
  if (!actions[id] && !existing.includes(id)) return;
  return {
    action: actions[id], editor: editors[id], waits: waits[id],
    next: next[id] ?? (["pdf-to-word", "pdf-to-excel", "pdf-to-powerpoint", "pdf-to-text", "image-to-text", "join-files", "split-file", "favicon-maker"].includes(id)
      ? ["zip-files", "split-file", "checksum"]
      : id.endsWith("-pdf") || id === "pages-per-sheet" || id === "pdf-remove-details"
        ? ["compress-pdf", "merge-pdf", "split-pdf"]
        : ["compress-image", "resize-image", "images-to-pdf"]),
  };
}
