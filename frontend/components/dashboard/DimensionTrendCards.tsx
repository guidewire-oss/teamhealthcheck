import { Minus, TrendingDown, TrendingUp } from 'lucide-react';
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { DimensionTrendCard } from '@/lib/dashboard/manager-summary';

/** Restored per-dimension sparklines. Missing scores stay empty; there is no corner latest-value. */
export default function DimensionTrendCards({ cards }: { cards: DimensionTrendCard[] }) {
  if (cards.length === 0) {
    return <p className="text-gray-500 text-center py-12">No trend data available</p>;
  }

  return (
    <div data-testid="dimension-trend-cards" className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
      {cards.map((card) => {
        const scoredCount = card.points.filter((point) => point.value != null).length;
        // One score has no prior point, so the stored "stable" fallback is not a classification.
        const lineColor = scoredCount < 2
          ? '#9CA3AF'
          : card.direction === 'up'
            ? '#10B981'
            : card.direction === 'down'
              ? '#EF4444'
              : '#F59E0B';
        return (
          <div
            key={card.dimensionId}
            data-testid={`dimension-trend-${card.dimensionId}`}
            className="border rounded-xl p-3 flex flex-col gap-1.5 hover:shadow-md transition-shadow"
          >
            <h4 className="text-xs font-semibold text-gray-700 leading-tight">{card.name}</h4>
            <div className="flex items-center gap-1 text-xs min-h-4">
              {scoredCount >= 2 && card.direction === 'up' && <TrendingUp className="w-3.5 h-3.5 text-green-500 flex-shrink-0" />}
              {scoredCount >= 2 && card.direction === 'down' && <TrendingDown className="w-3.5 h-3.5 text-red-500 flex-shrink-0" />}
              {scoredCount >= 2 && card.direction === 'stable' && <Minus className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />}
              {scoredCount >= 2 && (
                <span
                  className={
                    card.direction === 'up' ? 'text-green-600' : card.direction === 'down' ? 'text-red-600' : 'text-gray-400'
                  }
                >
                  {card.direction === 'up' ? 'Improving' : card.direction === 'down' ? 'Declining' : 'Stable'}
                </span>
              )}
            </div>
            {card.points.length > 1 ? (
              <ResponsiveContainer width="100%" height={52}>
                <LineChart data={card.points} margin={{ top: 4, right: 4, left: 4, bottom: 4 }}>
                  <XAxis dataKey="label" hide />
                  <YAxis domain={[1, 3]} hide />
                  <Line
                    type="monotone"
                    dataKey="value"
                    stroke={lineColor}
                    strokeWidth={2}
                    connectNulls={false}
                    dot={{ r: 3, fill: lineColor }}
                    activeDot={{ r: 4 }}
                  />
                  <Tooltip
                    contentStyle={{
                      fontSize: '11px',
                      padding: '6px 10px',
                      borderRadius: '6px',
                      backgroundColor: '#1f2937',
                      border: '1px solid #374151',
                      color: '#f9fafb',
                    }}
                    labelStyle={{ color: '#e5e7eb', fontWeight: 600, marginBottom: '2px' }}
                    itemStyle={{ color: '#d1fae5' }}
                    cursor={{ stroke: '#6366f1', strokeWidth: 1, strokeDasharray: '3 3' }}
                    formatter={(value) => {
                      const numeric = typeof value === 'number' ? value : Number(value);
                      return [Number.isFinite(numeric) ? numeric.toFixed(2) : '—', 'Score'];
                    }}
                    labelFormatter={(_label, payload) => {
                      const point = payload?.[0]?.payload as { period?: string; label?: string } | undefined;
                      const period = point?.label || point?.period || String(_label ?? '');
                      return `${card.name} · Period: ${period}`;
                    }}
                  />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-[52px] flex items-center justify-center text-xs text-gray-300">Single period</div>
            )}
          </div>
        );
      })}
    </div>
  );
}
