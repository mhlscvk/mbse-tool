import { describe, it, expect } from 'vitest';
import { needsNumber, placeBadges, BADGE_R } from './connectionNumbers.js';

describe('numbered connections', () => {
  it('numbers connection texts and leaves short keywords on the line', () => {
    expect(needsNumber('anaKart.usb → usb')).toBe(true);
    expect(needsNumber('«verify»')).toBe(false);
    expect(needsNumber(undefined)).toBe(false);
  });

  it('puts a number near both ends of a line', () => {
    const [a, b] = placeBadges([{ id: 'e', route: [{ x: 0, y: 0 }, { x: 200, y: 0 }] }]).get('e')!;
    expect(a).toEqual({ x: 16, y: 0 });
    expect(b).toEqual({ x: 184, y: 0 });
  });

  it('keeps numbers of lines that share an end apart', () => {
    const route = [{ x: 0, y: 0 }, { x: 0, y: 200 }];
    const spots = placeBadges([{ id: 'a', route }, { id: 'b', route }]);
    const all = [...spots.get('a')!, ...spots.get('b')!];
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        expect(Math.hypot(all[i].x - all[j].x, all[i].y - all[j].y)).toBeGreaterThanOrEqual(BADGE_R * 2);
      }
    }
  });

  it('gives a short line one number', () => {
    expect(placeBadges([{ id: 'e', route: [{ x: 0, y: 0 }, { x: 20, y: 0 }] }]).get('e')).toHaveLength(1);
  });
});
