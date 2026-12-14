import { describe, expect, it } from 'vitest';
import { readableDocumentName } from './documentName';

describe('readableDocumentName', () => {
  it('shows a legacy URL-encoded Cyrillic filename', () => {
    expect(readableDocumentName('%D0%94%D0%BE%D0%BA%D1%83%D0%BC%D0%B5%D0%BD%D1%82.pdf')).toBe('Документ.pdf');
  });

  it('preserves ordinary and malformed filenames', () => {
    expect(readableDocumentName('Снимок экрана.png')).toBe('Снимок экрана.png');
    expect(readableDocumentName('report%broken.pdf')).toBe('report%broken.pdf');
    expect(readableDocumentName('%00file.pdf')).toBe('%00file.pdf');
  });
});
