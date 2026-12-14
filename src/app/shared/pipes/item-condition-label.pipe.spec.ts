import { describe, expect, it } from 'vitest';
import { ItemConditionLabelPipe } from './item-condition-label.pipe';

describe('ItemConditionLabelPipe', () => {
  it('erhält ältere Belegtexte und übersetzt frühere Zustandswerte', () => {
    const pipe = new ItemConditionLabelPipe();
    expect(pipe.transform('good')).toBe('Gut');
    expect(pipe.transform('acceptable')).toBe('Akzeptabel');
    expect(pipe.transform('Kaum getragen')).toBe('Kaum getragen');
    expect(pipe.transform(undefined)).toBe('');
  });

  it('behält die kurzen Zustandsangaben auf Lageretiketten', () => {
    const pipe = new ItemConditionLabelPipe();
    expect(pipe.transform('new', 'label')).toBe('Neu (OVP)');
    expect(pipe.transform('defective', 'label')).toBe('Defekt');
    expect(pipe.transform(null, 'label')).toBe('Gebraucht');
  });

  it('übersetzt alle Zustände in klare deutsche Bezeichnungen', () => {
    const pipe = new ItemConditionLabelPipe();

    expect(pipe.transform('new')).toBe('Neu');
    expect(pipe.transform('like_new')).toBe('Wie neu');
    expect(pipe.transform('very_good')).toBe('Sehr gut');
    expect(pipe.transform('used')).toBe('Gebraucht');
    expect(pipe.transform('heavily_used')).toBe('Stark gebraucht');
    expect(pipe.transform('defective')).toBe('Defekt / Ersatzteil');
  });
});
