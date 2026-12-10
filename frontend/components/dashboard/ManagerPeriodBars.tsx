import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { groupedTrendBars, TrendPeriodScores } from '@/lib/dashboard/manager-summary';

export default function ManagerPeriodBars({ periods }: { periods: TrendPeriodScores[] }) {
  const { bars, legend, skippedUnparsed } = groupedTrendBars(periods);
  const chartRows = bars.map((bar) => {
    const row: Record<string, string | number> = { dimension: bar.dimension };
    bar.periods.forEach((period, index) => {
      if (period.score != null) row[`p${index}`] = period.score;
    });
    return row;
  });

  if (legend.length === 0) {
    return <p className="text-gray-500 text-center py-12">No post-workshop trend data for this team</p>;
  }

  return (
    <div data-testid="manager-period-bars">
      {skippedUnparsed.length > 0 && (
        <p className="mb-3 text-xs text-amber-700">
          These stored periods were left out of the chart because their labels could not be ordered: {skippedUnparsed.join(', ')}
        </p>
      )}
      <div className="overflow-x-auto">
        <div className="min-w-[720px] h-[460px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartRows} margin={{ top: 8, right: 16, left: 0, bottom: 80 }} barCategoryGap="20%" barGap={2}>
              <CartesianGrid strokeDasharray="3 3" />
              <XAxis dataKey="dimension" interval={0} angle={-35} textAnchor="end" height={80} tick={{ fontSize: 11 }} />
              <YAxis domain={[0, 3]} ticks={[1, 2, 3]} tick={{ fontSize: 12 }} width={36} />
              <Tooltip
                itemSorter="dataKey"
                formatter={(value, name) => [typeof value === 'number' ? value.toFixed(2) : String(value), String(name)]}
                labelFormatter={(dimension) => String(dimension)}
              />
              <Legend itemSorter="dataKey" />
              {legend.map((item, index) => (
                <Bar
                  key={item.period}
                  dataKey={`p${index}`}
                  name={item.label}
                  fill={item.color}
                  maxBarSize={12}
                />
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
