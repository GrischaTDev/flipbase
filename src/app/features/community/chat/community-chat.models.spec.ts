import { describe, expect, it } from 'vitest';
import { mentionAtCaret, retainedMentions } from './community-chat.models';

const anna = { id: 'a', name: 'Anna', handle: 'anna-01' };
const mark = { id: 'm', name: 'Mark', handle: 'mrk_2' };

describe('Erwähnungen im Gemeinschaftsraum', () => {
  it('berücksichtigt die Schreibposition und unterscheidet E-Mail-Adressen', () => {
    expect(mentionAtCaret('Hallo @an, alles klar?', 9)).toEqual({ start: 6, query: 'an' });
    expect(mentionAtCaret('@Özg', 4)).toEqual({ start: 0, query: 'Özg' });
    expect(mentionAtCaret('Hi @李', 5)).toEqual({ start: 3, query: '李' });
    expect(mentionAtCaret('name@flipbase', 13)).toBeNull();
    expect(mentionAtCaret('Hallo\n@', 7)).toEqual({ start: 6, query: '' });
  });
  it('behält ausschließlich bewusst ausgewählte, vollständig vorhandene Kürzel', () => {
    expect(retainedMentions('@anna-01, @mrk_2! @anna-01', [anna])).toEqual([anna]);
    expect(retainedMentions('🙂 @anna-01x @mrk_2.', [anna, mark])).toEqual([mark]);
    expect(retainedMentions('Kontakt@anna-01', [anna])).toEqual([]);
    expect(retainedMentions('@anna-01', [])).toEqual([]);
  });
});
