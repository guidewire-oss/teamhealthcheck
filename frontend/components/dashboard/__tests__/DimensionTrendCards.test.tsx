import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import DimensionTrendCards from '@/components/dashboard/DimensionTrendCards';
import { dimensionTrendSeries } from '@/lib/dashboard/manager-summary';

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  LineChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  XAxis: () => null,
  YAxis: () => null,
  Tooltip: () => null,
  Line: ({ stroke }: { stroke: string }) => <div data-testid="trend-line" data-stroke={stroke} />,
}));

describe('By Dimension trend line colours', () => {
  const cards = dimensionTrendSeries([
    { period: '2026 H1', scores: { mission: 1, value: 3, speed: 2, teamwork: 2 } },
    { period: '2026 H2', scores: { mission: 3, value: 1, speed: 2.05, teamwork: null } },
  ]);

  it('colours improving green, stable yellow, and declining red', () => {
    render(<DimensionTrendCards cards={cards} />);

    const stroke = (dimensionId: string) => {
      const card = screen.getByTestId(`dimension-trend-${dimensionId}`);
      return card.querySelector('[data-testid="trend-line"]')?.getAttribute('data-stroke');
    };

    expect(cards.find((card) => card.dimensionId === 'mission')?.direction).toBe('up');
    expect(cards.find((card) => card.dimensionId === 'speed')?.direction).toBe('stable');
    expect(cards.find((card) => card.dimensionId === 'value')?.direction).toBe('down');
    expect(stroke('mission')).toBe('#10B981');
    expect(stroke('speed')).toBe('#F59E0B');
    expect(stroke('value')).toBe('#EF4444');
    expect(screen.getByTestId('dimension-trend-mission')).toHaveTextContent('Improving');
    expect(screen.getByTestId('dimension-trend-speed')).toHaveTextContent('Stable');
    expect(screen.getByTestId('dimension-trend-value')).toHaveTextContent('Declining');
  });

  it('does not colour a single score as stable', () => {
    render(<DimensionTrendCards cards={cards} />);
    const card = screen.getByTestId('dimension-trend-teamwork');
    expect(cards.find((item) => item.dimensionId === 'teamwork')?.direction).toBe('stable');
    expect(card.querySelector('[data-testid="trend-line"]')).toHaveAttribute('data-stroke', '#9CA3AF');
    expect(card).not.toHaveTextContent('Stable');
  });
});
