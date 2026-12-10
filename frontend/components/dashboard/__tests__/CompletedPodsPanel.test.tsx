import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CompletedPodsPanel from '@/components/dashboard/CompletedPodsPanel';

describe('Completed pods panel', () => {
  it('lists every pod, including a long name and a repeated pod in another period', () => {
    const longName = 'Northwind Platform Reliability Pod with a name that must wrap';
    const pods = Array.from({ length: 60 }, (_, index) => ({
      teamId: `pod-${index}`,
      teamName: index === 0 ? longName : `Pod ${index}`,
      hasScore: true,
    }));
    render(<CompletedPodsPanel groups={[
      { period: '2026 H1', pods: pods.slice(0, 30) },
      { period: '2026 H2', pods: [{ teamId: 'pod-0', teamName: longName, hasScore: false }, ...pods.slice(30)] },
    ]} />);

    expect(screen.getByRole('heading', { name: 'Completed pods' })).toBeInTheDocument();
    expect(screen.getByText('Post-workshop submissions by assessment period')).toBeInTheDocument();
    expect(screen.getByText(/H1 2026/)).toHaveTextContent('(30 pods)');
    expect(screen.getByText(/H2 2026/)).toHaveTextContent('(31 pods)');
    expect(screen.getAllByText(longName)).toHaveLength(2);
    expect(screen.getByTestId('completed-pod-2026 H2-pod-0')).toBeInTheDocument();
    expect(screen.getByTestId('completed-pod-2026 H1-pod-29')).toBeInTheDocument();
    const scroller = screen.getByTestId('completed-pods-scroll');
    expect(scroller).toHaveAttribute('tabindex', '0');
    expect(scroller.className).toContain('overflow-y-auto');
    expect(screen.getByTestId('completed-pod-2026 H1-pod-0').className).toContain('rounded-lg');
    expect(screen.queryByText(/Missing scores are left out/)).not.toBeInTheDocument();
    expect(screen.queryByTestId('completed-pods-scroll-hint')).not.toBeInTheDocument();
  });

  it('shows an empty state instead of a chart-shaped zero', () => {
    render(<CompletedPodsPanel groups={[]} />);
    expect(screen.getByTestId('completed-pods-empty')).toHaveTextContent('No completed post-workshop surveys');
  });
});
