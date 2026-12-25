import { expect, it } from 'vitest';
import { annotatedName } from '../../src/media/pdf-export.ts';

it('a score saved with its annotations says so once, however often it is opened and written on again', () => {
  expect(annotatedName('Sonata.pdf')).toBe('Sonata (annotated).pdf');
  expect(annotatedName('Sonata (annotated).pdf')).toBe('Sonata (annotated).pdf');
  expect(annotatedName('Sonate.PDF', 'annotée')).toBe('Sonate (annotée).pdf');
  expect(annotatedName('Scan.jpg')).toBe('Scan (annotated).pdf');
});
