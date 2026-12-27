import {
  AUTOMATIC_RELIST_PHOTO_ASPECT_TOLERANCE,
  AUTOMATIC_RELIST_PHOTO_FRAME_COLOR,
  fitAutomaticRelistPhoto,
  type AutomaticRelistPhotoFrame,
} from '../models/automatic-relist-photo-frame';
import { compositeRelistPhoto, RELIST_EDGE_SAMPLE_RADIUS } from '../models/relist-photo-composite';
import {
  automaticRelistAlignmentError,
  type RelistAffine,
} from './automatic-relist-photo-registration';

const MAX_ANALYSIS_EDGE = 900;
const MAX_OUTPUT_EDGE = 2400;
const MAX_OUTPUT_BYTES = 15 * 1024 * 1024;

export type PhotoRectangle = Pick<AutomaticRelistPhotoFrame, 'x' | 'y' | 'width' | 'height'>;
export type PhotoContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type PhotoSurface = (width: number, height: number) => PhotoContext;

export interface RelistBackgroundDetail {
  readonly sceneToOriginal: RelistAffine;
  readonly retouched: Uint8ClampedArray<ArrayBuffer>;
}

export function hasNativeSceneDetail(original: ImageBitmap, scene: ImageBitmap): boolean {
  return (
    Math.max(original.width, original.height) > MAX_ANALYSIS_EDGE &&
    Math.max(scene.width, scene.height) > MAX_ANALYSIS_EDGE
  );
}

export function analysisGeometry(
  original: ImageBitmap,
  cutout: ImageBitmap,
  scene: ImageBitmap,
  inputFrame: AutomaticRelistPhotoFrame | undefined,
): { width: number; height: number; photo: PhotoRectangle } {
  const frame = inputFrame
    ? fitAutomaticRelistPhoto(
        original.width,
        original.height,
        inputFrame.frameWidth,
        inputFrame.frameHeight,
      )
    : null;
  if (
    inputFrame &&
    (!frame ||
      frame.x !== inputFrame.x ||
      frame.y !== inputFrame.y ||
      frame.width !== inputFrame.width ||
      frame.height !== inputFrame.height)
  ) {
    throw automaticRelistAlignmentError();
  }
  const frameWidth = frame?.frameWidth ?? original.width;
  const frameHeight = frame?.frameHeight ?? original.height;
  const frameRatio = frameWidth / frameHeight;
  if (
    [cutout, scene].some(
      (image) =>
        Math.abs(image.width / image.height / frameRatio - 1) >
        AUTOMATIC_RELIST_PHOTO_ASPECT_TOLERANCE,
    )
  ) {
    throw automaticRelistAlignmentError();
  }
  const scale = Math.min(1, MAX_ANALYSIS_EDGE / Math.max(frameWidth, frameHeight));
  const width = Math.max(1, Math.round(frameWidth * scale));
  const height = Math.max(1, Math.round(frameHeight * scale));
  const photo = frame
    ? {
        x: (frame.x * width) / frameWidth,
        y: (frame.y * height) / frameHeight,
        width: (frame.width * width) / frameWidth,
        height: (frame.height * height) / frameHeight,
      }
    : { x: 0, y: 0, width, height };
  if (Math.min(photo.width, photo.height) < 48) throw automaticRelistAlignmentError();
  return { width, height, photo };
}

export function rasterPhoto(
  surface: PhotoSurface,
  bitmap: ImageBitmap,
  width: number,
  height: number,
  photo?: PhotoRectangle,
): ImageData {
  const context = surface(width, height);
  context.imageSmoothingQuality = 'high';
  if (photo) {
    context.fillStyle = AUTOMATIC_RELIST_PHOTO_FRAME_COLOR;
    context.fillRect(0, 0, width, height);
    context.clearRect(photo.x, photo.y, photo.width, photo.height);
    context.drawImage(bitmap, photo.x, photo.y, photo.width, photo.height);
  } else {
    context.drawImage(bitmap, 0, 0, width, height);
  }
  return context.getImageData(0, 0, width, height);
}

function drawNativeBackground(
  surface: PhotoSurface,
  output: PhotoContext,
  scene: PhotoContext,
  bitmap: ImageBitmap,
  photo: PhotoRectangle,
  detail: RelistBackgroundDetail,
): void {
  const [a, b, tx, c, d, ty] = detail.sceneToOriginal;
  const { width: analysisWidth, height: analysisHeight } = scene.canvas;
  const { width, height } = output.canvas;
  const outputX = width / photo.width;
  const outputY = height / photo.height;
  const modelX = analysisWidth / bitmap.width;
  const modelY = analysisHeight / bitmap.height;

  // OpenCV bezieht die Transformation auf Pixelmittelpunkte. Im Canvas liegt die
  // Mitte des ersten Pixels jeweils bei 0,5. Die Unterlage füllt freie Bildränder.
  output.save();
  output.setTransform(
    a * modelX * outputX,
    c * modelX * outputY,
    b * modelY * outputX,
    d * modelY * outputY,
    (tx + (1 - a - b) / 2 - photo.x) * outputX,
    (ty + (1 - c - d) / 2 - photo.y) * outputY,
  );
  output.drawImage(bitmap, 0, 0);
  output.restore();

  // Die lokal reparierten Pixel verdecken den möglichen zweiten Modellumriss.
  const matte = surface(analysisWidth, analysisHeight);
  const matteImage = new ImageData(analysisWidth, analysisHeight);
  for (let offset = 0; offset < detail.retouched.length; offset++) {
    matteImage.data[offset * 4 + 3] = detail.retouched[offset]!;
  }
  matte.putImageData(matteImage, 0, 0);
  scene.globalCompositeOperation = 'destination-in';
  scene.drawImage(matte.canvas, 0, 0);
  output.drawImage(scene.canvas, photo.x, photo.y, photo.width, photo.height, 0, 0, width, height);
}

export async function renderComposite(
  surface: PhotoSurface,
  original: ImageBitmap,
  background: ImageData,
  alpha: ImageData,
  photo: PhotoRectangle,
  nativeScene?: { readonly bitmap: ImageBitmap; readonly detail: RelistBackgroundDetail },
  yieldFrame?: () => Promise<void>,
): Promise<Blob> {
  const scale = Math.min(1, MAX_OUTPUT_EDGE / Math.max(original.width, original.height));
  const width = Math.max(1, Math.round(original.width * scale));
  const height = Math.max(1, Math.round(original.height * scale));
  const scene = surface(background.width, background.height);
  scene.putImageData(background, 0, 0);
  const mask = surface(alpha.width, alpha.height);
  mask.putImageData(alpha, 0, 0);
  const output = surface(width, height);
  output.imageSmoothingQuality = 'high';
  output.drawImage(scene.canvas, photo.x, photo.y, photo.width, photo.height, 0, 0, width, height);
  if (nativeScene) {
    drawNativeBackground(surface, output, scene, nativeScene.bitmap, photo, nativeScene.detail);
  }
  const strip = surface(width, Math.min(height, 256 + 2 * RELIST_EDGE_SAMPLE_RADIUS));
  strip.imageSmoothingQuality = 'high';
  for (let row = 0; row < height; row += 256) {
    if (row && yieldFrame) await yieldFrame();
    const top = Math.max(0, row - RELIST_EDGE_SAMPLE_RADIUS);
    const end = Math.min(height, row + 256 + RELIST_EDGE_SAMPLE_RADIUS);
    const rows = end - top;
    strip.clearRect(0, 0, width, rows);
    strip.drawImage(original, 0, -top, width, height);
    const source = strip.getImageData(0, 0, width, rows);
    strip.clearRect(0, 0, width, rows);
    strip.drawImage(
      mask.canvas,
      photo.x,
      photo.y,
      photo.width,
      photo.height,
      0,
      -top,
      width,
      height,
    );
    const coverage = strip.getImageData(0, 0, width, rows);
    const edited = output.getImageData(0, top, width, rows);
    compositeRelistPhoto(source.data, coverage.data, edited.data, width);
    output.putImageData(edited, 0, top, 0, row - top, width, Math.min(256, height - row));
  }
  const image =
    'convertToBlob' in output.canvas
      ? await output.canvas.convertToBlob({ type: 'image/png' })
      : await new Promise<Blob | null>((resolve) => {
          const canvas = output.canvas as HTMLCanvasElement;
          canvas.toBlob(resolve, 'image/png');
        });
  if (!image) throw new Error('Die Bildvorschau konnte nicht erstellt werden.');
  if (image.size > MAX_OUTPUT_BYTES) {
    if (nativeScene) {
      return renderComposite(surface, original, background, alpha, photo, undefined, yieldFrame);
    }
    throw new Error('Die Bildvorschau ist zu groß.');
  }
  return image;
}
