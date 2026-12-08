import { describe, expect, it } from 'vitest';
import { cn } from './cn';

describe('cn', () => {
  it('lets later width/height/display override earlier ones per variant', () => {
    expect(cn('w-full h-11 px-3', 'w-auto h-10')).toBe('px-3 w-auto h-10');
    expect(cn('inline-flex items-center', 'hidden lg:inline-flex')).toBe('items-center hidden lg:inline-flex');
  });
  it('keeps unrelated utilities and falsy parts out', () => {
    expect(cn('text-[15px] text-ink', false, null, 'rounded-md', 'rounded-full')).toBe('text-[15px] text-ink rounded-full');
  });
});
