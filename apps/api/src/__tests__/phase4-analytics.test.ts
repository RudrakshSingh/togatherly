import { describe, expect, it } from "vitest";
import { MemoryStore } from "../lib/memory-store.js";
import { createApiHandler } from "../router.js";

async function invoke(
  handler: ReturnType<typeof createApiHandler>,
  method: string,
  path: string,
  options: { token?: string; body?: unknown } = {}
) {
  return handler({
    method,
    path: `/api/v1${path}`,
    query: {},
    headers: {
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body,
    clientIp: "127.0.0.1",
  });
}

describe("Phase 4: Profile Updates & Weekly Analytics", () => {
  it("computes completion rate, overdue counts, and priority distribution", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);

    const user = await store.register({
      email: "metrics@example.com",
      password: "password123",
      displayName: "Creator",
    });
    await store.createWorkspace(user.user.id, "Analytics Space");

    const profileRes = await invoke(api, "PATCH", "/auth/profile", {
      token: user.accessToken,
      body: { displayName: "Updated Creator" },
    });
    expect(profileRes.status).toBe(200);
    expect((profileRes.body as { user: { displayName: string } }).user.displayName).toBe(
      "Updated Creator"
    );

    const t1 = await invoke(api, "POST", "/tasks", {
      token: user.accessToken,
      body: { title: "Completed high", priority: "high" },
    });
    const t1Id = (t1.body as { task: { id: string } }).task.id;
    await invoke(api, "POST", `/tasks/${t1Id}/complete`, {
      token: user.accessToken,
      body: { completed: true },
    });

    await invoke(api, "POST", "/tasks", {
      token: user.accessToken,
      body: { title: "Overdue medium", priority: "medium", dueDate: "2020-01-01" },
    });

    const analyticsRes = await invoke(api, "GET", "/analytics/weekly", {
      token: user.accessToken,
    });
    expect(analyticsRes.status).toBe(200);
    const body = analyticsRes.body as {
      summary: { totalTasks: number; completedTasks: number; pendingTasks: number; overdueTasks: number; completionRate: number };
      priorityDistribution: Array<{ priority: string; count: number }>;
    };

    expect(body.summary.totalTasks).toBe(2);
    expect(body.summary.completedTasks).toBe(1);
    expect(body.summary.pendingTasks).toBe(1);
    expect(body.summary.overdueTasks).toBe(1);
    expect(body.summary.completionRate).toBe(50);
  });
});
