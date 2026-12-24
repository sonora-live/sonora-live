import { describe, expect, it } from 'vitest';
import { firstSign, initials } from '../../src/media/initials.ts';

describe('what stands for someone without a picture', () => {
  it('is the first letter of their first and last name', () => {
    expect(initials('Clara Wieck')).toBe('CW');
    expect(initials('  émilie de la tour ')).toBe('ÉT');
    expect(initials('Leo')).toBe('L');
    expect(initials('')).toBe('?');
    expect(initials('李 小龙')).toBe('李小');
  });

  it('a flag, or a letter whose accent is written apart, is one sign', () => {
    expect(initials('🇫🇷 Léo')).toBe('🇫🇷L');
    expect(firstSign('🇫🇷Léo')).toBe('🇫🇷');
    expect(firstSign('E\u0301milie')).toBe('E\u0301');
    expect(firstSign('👩🏽‍🎤 Ana')).toBe('👩🏽‍🎤');
  });
});
