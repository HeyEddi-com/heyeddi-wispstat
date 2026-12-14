import { describe, expect, it } from 'vitest';
import { parseHeatName, parseScrollName, HEAT_GRID } from '../src/api/heatmap';

describe('heatmap parsers', () => {
  it('parses grid cells', () => {
    expect(parseHeatName('hm.0.0')).toEqual({ gx: 0, gy: 0, device: '' });
    expect(parseHeatName(`hm.${HEAT_GRID - 1}.${HEAT_GRID - 1}`)).toEqual({
      gx: HEAT_GRID - 1,
      gy: HEAT_GRID - 1,
      device: '',
    });
    expect(parseHeatName('hm.12.0')).toBeNull();
    expect(parseHeatName('hm.3.4.m')).toEqual({ gx: 3, gy: 4, device: 'mobile' });
    expect(parseHeatName('hm.3.4.t')).toEqual({ gx: 3, gy: 4, device: 'tablet' });
    expect(parseHeatName('hm.3.4.d')).toEqual({ gx: 3, gy: 4, device: 'desktop' });
    expect(parseHeatName('hm.3.4.x')).toBeNull();
    expect(parseHeatName('outbound:x.com')).toBeNull();
  });

  it('parses scroll milestones', () => {
    expect(parseScrollName('scroll.25')).toBe(25);
    expect(parseScrollName('scroll.100')).toBe(100);
    expect(parseScrollName('scroll.30')).toBeNull();
  });
});
