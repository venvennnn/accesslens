/** Blur detected faces before an opted-in upload. If detection fails, the original is not uploaded. */
export async function blurFaces(blob: Blob): Promise<Blob> {
  const { FaceDetector, FilesetResolver } = await import("@mediapipe/tasks-vision");
  const vision = await FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm",
  );
  const detector = await FaceDetector.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath:
        "https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite",
      delegate: "CPU",
    },
    runningMode: "IMAGE",
    minDetectionConfidence: 0.4,
  });
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Could not blur the photo.");
  context.drawImage(bitmap, 0, 0);
  const detections = detector.detect(canvas).detections;
  for (const detection of detections) {
    const box = detection.boundingBox;
    if (!box) continue;
    const pad = 12;
    const x = Math.max(0, Math.floor(box.originX - pad));
    const y = Math.max(0, Math.floor(box.originY - pad));
    const w = Math.min(canvas.width - x, Math.ceil(box.width + pad * 2));
    const h = Math.min(canvas.height - y, Math.ceil(box.height + pad * 2));
    if (w <= 0 || h <= 0) continue;
    const chip = document.createElement("canvas");
    chip.width = w;
    chip.height = h;
    const chipContext = chip.getContext("2d");
    if (!chipContext) continue;
    chipContext.filter = "blur(14px)";
    chipContext.drawImage(canvas, x, y, w, h, 0, 0, w, h);
    context.drawImage(chip, x, y);
  }
  detector.close();
  bitmap.close();
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => (result ? resolve(result) : reject(new Error("Could not encode the blurred photo."))), "image/jpeg", 0.85);
  });
}
