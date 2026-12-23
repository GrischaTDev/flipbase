import { describe, expect, it } from 'vitest';
import { imageCropPreview } from './image-crop-preview.directive';

describe('Vorschau unveränderter Originaldateien', () => {
  it('stellt den ausgewählten linken Bildteil mittig ohne neue Datei dar', () => {
    const result = imageCropPreview(
      { x: 0, y: 0, width: 0.5, height: 1, rotation: 0 },
      1200,
      600,
      100,
      100,
      false,
    );
    expect(result.transform).toBe('translate(50px,0px) rotate(0deg) scale(2,1)');
    expect(result.clipPath).toBe('polygon(0% 0%,50% 0%,50% 100%,0% 100%)');
  });
  it('dreht den Ausschnitt um die Bildmitte und zeigt ihn in der Großansicht vollständig', () => {
    const result = imageCropPreview(
      { x: 0.25, y: 0, width: 0.5, height: 1, rotation: 90 },
      1200,
      600,
      200,
      100,
      true,
    );
    expect(result.transform).toBe('translate(0px,0px) rotate(90deg) scale(1,1)');
    expect(result.clipPath).toBe('polygon(25% 100%,25% 0%,75% 0%,75% 100%)');
  });
});
