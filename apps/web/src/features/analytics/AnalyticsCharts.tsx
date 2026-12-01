import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { WeeklyAnalytics } from "@togetherly/types";
import { Card, Skeleton } from "../../components/ui/Primitives";

const PRIORITY_COLORS: Record<string, string> = {
  high: "#E11D48",
  medium: "#D97706",
  low: "#4F7460",
};

export function AnalyticsCharts({
  data,
  loading,
}: {
  data?: WeeklyAnalytics;
  loading: boolean;
}) {
  if (loading) {
    return (
      <div className="grid md:grid-cols-2 gap-4">
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!data) return null;

  const { summary, weeklyCompletions, priorityDistribution } = data;
  const nonZeroPriorities = priorityDistribution.filter((p) => p.count > 0);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="p-3.5">
          <p className="text-[11px] text-ink-muted">Total tasks</p>
          <p className="text-xl font-semibold text-ink">{summary.totalTasks}</p>
        </Card>
        <Card className="p-3.5">
          <p className="text-[11px] text-ink-muted">Pending</p>
          <p className="text-xl font-semibold text-ink">{summary.pendingTasks}</p>
        </Card>
        <Card className="p-3.5">
          <p className="text-[11px] text-ink-muted">Overdue</p>
          <p className="text-xl font-semibold text-rose-600">{summary.overdueTasks}</p>
        </Card>
        <Card className="p-3.5">
          <p className="text-[11px] text-ink-muted">Completion rate</p>
          <p className="text-xl font-semibold text-plum">{summary.completionRate}%</p>
        </Card>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <Card className="p-4 sm:p-5 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-ink">Weekly completions</h3>
            <p className="text-xs text-ink-muted">Created vs. completed over the past 6 weeks</p>
          </div>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={weeklyCompletions} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#EFE6EA" />
                <XAxis dataKey="weekLabel" tick={{ fontSize: 11, fill: "#887C85" }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#887C85" }} />
                <Tooltip
                  contentStyle={{
                    borderRadius: "12px",
                    border: "1px solid #E9D9E1",
                    fontSize: "12px",
                  }}
                />
                <Bar dataKey="created" name="Created" fill="#DCEBE2" radius={[6, 6, 0, 0]} />
                <Bar dataKey="completed" name="Completed" fill="#74566D" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        <Card className="p-4 sm:p-5 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-ink">Priority breakdown</h3>
            <p className="text-xs text-ink-muted">Distribution across high, medium, and low tasks</p>
          </div>
          {nonZeroPriorities.length === 0 ? (
            <div className="h-56 flex items-center justify-center text-xs text-ink-muted">
              Add tasks to view priority distribution.
            </div>
          ) : (
            <div className="h-56 w-full flex items-center">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={nonZeroPriorities}
                    dataKey="count"
                    nameKey="priority"
                    innerRadius={48}
                    outerRadius={78}
                    paddingAngle={4}
                  >
                    {nonZeroPriorities.map((entry) => (
                      <Cell
                        key={entry.priority}
                        fill={PRIORITY_COLORS[entry.priority] ?? "#74566D"}
                      />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value: number, name: string) => [`${value} tasks`, name.toUpperCase()]}
                    contentStyle={{
                      borderRadius: "12px",
                      border: "1px solid #E9D9E1",
                      fontSize: "12px",
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
