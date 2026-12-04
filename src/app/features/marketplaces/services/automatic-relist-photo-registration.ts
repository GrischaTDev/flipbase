import { RELIST_ALIGNMENT_MESSAGE } from '../models/automatic-relist-photo-frame';
import type { OpenCV } from '@opencvjs/worker';

export type RelistOpenCv = typeof OpenCV;
export type RelistCvMat = InstanceType<RelistOpenCv['Mat']>;
export type RelistAffine = readonly [number, number, number, number, number, number];
interface RelistPhotoRegistration {
  readonly matrix: RelistAffine;
  readonly distributedMatch: boolean;
  readonly nearIdentityMatch: boolean;
}

interface CvObject {
  delete(): void;
}

type KeepCvObject = <T extends CvObject>(object: T) => T;

export function useCvObjects<T>(work: (keep: KeepCvObject) => T): T {
  const objects: CvObject[] = [];
  try {
    return work((object) => {
      objects.push(object);
      return object;
    });
  } finally {
    for (let index = objects.length - 1; index >= 0; index--) objects[index]!.delete();
  }
}

export function automaticRelistAlignmentError(): Error {
  return new Error(RELIST_ALIGNMENT_MESSAGE);
}

interface Keypoint {
  readonly pt: { readonly x: number; readonly y: number };
}

interface Match {
  readonly queryIdx: number;
  readonly trainIdx: number;
  readonly distance: number;
}

function reciprocalMatches(
  cv: RelistOpenCv,
  matcher: InstanceType<RelistOpenCv['BFMatcher']>,
  source: RelistCvMat,
  target: RelistCvMat,
): Map<number, number> {
  return useCvObjects((keep) => {
    const neighbors = keep(new cv.DMatchVectorVector());
    matcher.knnMatch(source, target, neighbors, 2);
    const indexes = new Map<number, number>();
    for (let index = 0; index < neighbors.size(); index++) {
      const pair = neighbors.get(index) as unknown as {
        size(): number;
        get(i: number): Match;
        delete(): void;
      };
      try {
        if (pair.size() < 2) continue;
        const nearest = pair.get(0);
        if (nearest.distance < 0.83 * pair.get(1).distance) {
          indexes.set(nearest.queryIdx, nearest.trainIdx);
        }
      } finally {
        pair.delete();
      }
    }
    return indexes;
  });
}

export function registerRelistPhoto(
  cv: RelistOpenCv,
  sourceRgb: RelistCvMat,
  targetRgb: RelistCvMat,
  sourceMask: RelistCvMat,
): RelistPhotoRegistration {
  return useCvObjects((keep) => {
    const enhancement = keep(new cv.CLAHE(1.6, new cv.Size(8, 8)));
    const detector = keep(new cv.ORB(4500, 1.15, 10, 31, 0, 2, cv.ORB_HARRIS_SCORE, 31, 10));
    const empty = keep(new cv.Mat());
    const sourceGray = keep(new cv.Mat());
    const targetGray = keep(new cv.Mat());
    cv.cvtColor(sourceRgb, sourceGray, cv.COLOR_RGB2GRAY);
    cv.cvtColor(targetRgb, targetGray, cv.COLOR_RGB2GRAY);
    enhancement.apply(sourceGray, sourceGray);
    enhancement.apply(targetGray, targetGray);

    const sourceKeys = keep(new cv.KeyPointVector());
    const targetKeys = keep(new cv.KeyPointVector());
    const sourceDescriptors = keep(new cv.Mat());
    const targetDescriptors = keep(new cv.Mat());
    detector.detectAndCompute(sourceGray, sourceMask, sourceKeys, sourceDescriptors);
    detector.detectAndCompute(targetGray, empty, targetKeys, targetDescriptors);
    if (sourceDescriptors.rows < 10 || targetDescriptors.rows < 10) {
      throw automaticRelistAlignmentError();
    }

    const matcher = keep(new cv.BFMatcher(cv.NORM_HAMMING, false));
    const forwards = reciprocalMatches(cv, matcher, sourceDescriptors, targetDescriptors);
    const backwards = reciprocalMatches(cv, matcher, targetDescriptors, sourceDescriptors);
    const sourcePoints: number[] = [];
    const targetPoints: number[] = [];
    for (const [from, to] of forwards) {
      if (backwards.get(to) !== from) continue;
      const { pt: a } = sourceKeys.get(from) as Keypoint;
      const { pt: b } = targetKeys.get(to) as Keypoint;
      sourcePoints.push(a.x, a.y);
      targetPoints.push(b.x, b.y);
    }
    const matchCount = sourcePoints.length / 2;
    if (matchCount < 10) throw automaticRelistAlignmentError();

    const from = keep(cv.matFromArray(matchCount, 1, cv.CV_32FC2, sourcePoints));
    const to = keep(cv.matFromArray(matchCount, 1, cv.CV_32FC2, targetPoints));
    const inliers = keep(new cv.Mat());
    // ORB wird in diesem Build angeboten, die partielle Affinschätzung nicht.
    const transform = keep(
      cv.estimateAffine2D(from, to, inliers, cv.RANSAC, 3, 4000, 0.999, 15) as RelistCvMat,
    );
    if (transform.empty()) throw automaticRelistAlignmentError();

    const matrix = Array.from(transform.data64F) as unknown as RelistAffine;
    const [a, b, x, c, d, y] = matrix;
    const firstAxis = Math.hypot(a, c);
    const secondAxis = Math.hypot(b, d);
    const axisCorrelation = Math.abs((a * b + c * d) / (firstAxis * secondAxis));
    if (
      !matrix.every(Number.isFinite) ||
      !(a * d - b * c > 0) ||
      firstAxis < 0.6 ||
      firstAxis > 1.65 ||
      Math.abs(firstAxis / secondAxis - 1) > 0.1 ||
      axisCorrelation > 0.1
    ) {
      throw automaticRelistAlignmentError();
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const bounds = cv.boundingRect(sourceMask);
    const quadrants = [0, 0, 0, 0];
    const errors: number[] = [];
    for (let index = 0; index < matchCount; index++) {
      if (inliers.data[index] === 0) continue;
      const sx = sourcePoints[index * 2]!;
      const sy = sourcePoints[index * 2 + 1]!;
      const tx = targetPoints[index * 2]!;
      const ty = targetPoints[index * 2 + 1]!;
      const quadrant =
        Number(sx >= bounds.x + bounds.width / 2) + 2 * Number(sy >= bounds.y + bounds.height / 2);
      quadrants[quadrant] = quadrants[quadrant]! + 1;
      minX = Math.min(minX, tx);
      minY = Math.min(minY, ty);
      maxX = Math.max(maxX, tx);
      maxY = Math.max(maxY, ty);
      errors.push(Math.hypot(a * sx + b * sy + x - tx, c * sx + d * sy + y - ty));
    }
    errors.sort((left, right) => left - right);
    const inlierRatio = errors.length / matchCount;
    const medianError = errors[Math.floor(errors.length / 2)] ?? Infinity;
    if (
      errors.length < 10 ||
      inlierRatio < 0.3 ||
      Math.min(maxX - minX, maxY - minY) < 25 ||
      medianError > 2.5
    ) {
      throw automaticRelistAlignmentError();
    }

    // Bei glattem Stoff fehlen oft Merkmale in einem Teil des Artikels. Die neue Szene muss
    // dann sehr genau passen, und ihre Transformation darf am ganzen Artikel kaum etwas bewegen.
    const cornerDrifts = [bounds.x, bounds.x + bounds.width].flatMap((left) =>
      [bounds.y, bounds.y + bounds.height].map((top) =>
        Math.hypot((a - 1) * left + b * top + x, c * left + (d - 1) * top + y),
      ),
    );
    return {
      matrix,
      distributedMatch:
        inlierRatio >= 2 / 3 && medianError <= 1.5 && quadrants.every((count) => count >= 5),
      nearIdentityMatch:
        errors.length >= 25 &&
        inlierRatio >= 2 / 3 &&
        medianError <= 0.75 &&
        maxX - minX >= 0.6 * bounds.width &&
        maxY - minY >= 0.35 * bounds.height &&
        Math.max(...cornerDrifts) <= 2,
    };
  });
}
