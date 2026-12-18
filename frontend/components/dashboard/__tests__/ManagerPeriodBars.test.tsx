import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import ManagerPeriodBars from '@/components/dashboard/ManagerPeriodBars';

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  BarChart: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  CartesianGrid: () => null,
  XAxis: () => null,
  YAxis: () => null,
  Tooltip: ({ itemSorter }: { itemSorter?: string }) => <div data-testid="period-tooltip" data-sorter={itemSorter} />,
  Legend: ({ itemSorter }: { itemSorter?: string }) => <div data-testid="period-legend" data-sorter={itemSorter} />,
  Bar: ({ dataKey, name, fill }: { dataKey: string; name: string; fill: string }) => (
    <div data-testid="period-bar" data-key={dataKey} data-name={name} data-fill={fill} />
  ),
}));

describe('Overview period bars', () => {
  it('draws oldest period first and gives the fourth position bright orange', () => {
    render(
      <ManagerPeriodBars
        periods={[
          { period: '2026 H1', scores: { mission: 3 } },
          { period: '2024 H2', scores: { mission: 1 } },
          { period: '2025 H2', scores: { mission: 2 } },
          { period: '2025 H1', scores: { mission: 1 } },
        ]}
      />,
    );

    expect(screen.getByTestId('period-tooltip')).toHaveAttribute('data-sorter', 'dataKey');
    expect(screen.getByTestId('period-legend')).toHaveAttribute('data-sorter', 'dataKey');
    expect(screen.getAllByTestId('period-bar').map((bar) => [bar.getAttribute('data-name'), bar.getAttribute('data-fill')])).toEqual([
      ['H2 2024', '#DC2626'],
      ['H1 2025', '#2563EB'],
      ['H2 2025', '#16A34A'],
      ['H1 2026', '#f97316'],
    ]);
  });
});
