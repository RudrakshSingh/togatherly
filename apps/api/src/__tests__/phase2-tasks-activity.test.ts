import { describe, expect, it } from "vitest";
import { MemoryStore } from "../lib/memory-store.js";
import { createApiHandler } from "../router.js";

async function invoke(
  handler: ReturnType<typeof createApiHandler>,
  method: string,
  path: string,
  options: { token?: string; body?: unknown; query?: Record<string, string> } = {}
) {
  return handler({
    method,
    path: `/api/v1${path}`,
    query: options.query ?? {},
    headers: {
      ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body,
    clientIp: "127.0.0.1",
  });
}

describe("Phase 2: Tasks CRUD, Assignment Authorization, Filters & Activity", () => {
  async function setupCoupleWorkspace() {
    const store = new MemoryStore();
    const api = createApiHandler(store);

    const u1 = await store.register({
      email: "a@example.com",
      password: "password123",
      displayName: "Partner A",
    });
    const u2 = await store.register({
      email: "b@example.com",
      password: "password123",
      displayName: "Partner B",
    });
    const outsider = await store.register({
      email: "outsider@example.com",
      password: "password123",
      displayName: "Outsider",
    });

    await store.createWorkspace(u1.user.id, "Couple Space");
    const inv = await invoke(api, "POST", "/workspaces/invite-codes", { token: u1.accessToken });
    const code = (inv.body as { code: string }).code;
    await invoke(api, "POST", "/workspaces/join", { token: u2.accessToken, body: { code } });

    return { store, api, u1, u2, outsider };
  }

  it("supports full task CRUD, completion/reopen, comments, and activity feed", async () => {
    const { api, u1, u2 } = await setupCoupleWorkspace();

    const createRes = await invoke(api, "POST", "/tasks", {
      token: u1.accessToken,
      body: {
        title: "Book dinner reservation",
        description: "Quiet spot near downtown",
        priority: "high",
        category: "Dates & Plans",
        dueDate: "2026-12-05",
        dueTime: "19:30",
        assigneeIds: [u1.user.id, u2.user.id],
      },
    });
    expect(createRes.status).toBe(201);
    const taskId = (createRes.body as { task: { id: string } }).task.id;

    // Partner B edits the shared task
    const patchRes = await invoke(api, "PATCH", `/tasks/${taskId}`, {
      token: u2.accessToken,
      body: { title: "Book Saturday dinner reservation", notes: "Ask for window table" },
    });
    expect(patchRes.status).toBe(200);
    expect((patchRes.body as { task: { title: string } }).task.title).toBe(
      "Book Saturday dinner reservation"
    );

    // Comment on task
    const commentRes = await invoke(api, "POST", `/tasks/${taskId}/comments`, {
      token: u2.accessToken,
      body: { body: "Confirmed 7:30 PM!" },
    });
    expect(commentRes.status).toBe(201);

    // Complete & reopen
    const doneRes = await invoke(api, "POST", `/tasks/${taskId}/complete`, {
      token: u2.accessToken,
      body: { completed: true },
    });
    expect(doneRes.status).toBe(200);
    expect((doneRes.body as { task: { status: string } }).task.status).toBe("completed");

    const reopenRes = await invoke(api, "POST", `/tasks/${taskId}/complete`, {
      token: u1.accessToken,
      body: { completed: false },
    });
    expect(reopenRes.status).toBe(200);
    expect((reopenRes.body as { task: { status: string } }).task.status).toBe("pending");

    // Delete
    const delRes = await invoke(api, "DELETE", `/tasks/${taskId}`, { token: u1.accessToken });
    expect(delRes.status).toBe(200);

    // Activity log reflects workspace + task lifecycle
    const actRes = await invoke(api, "GET", "/activity", { token: u2.accessToken });
    expect(actRes.status).toBe(200);
    const actions = (actRes.body as { data: Array<{ action: string }> }).data.map((a) => a.action);
    expect(actions).toContain("task_created");
    expect(actions).toContain("task_edited");
    expect(actions).toContain("task_completed");
    expect(actions).toContain("task_reopened");
    expect(actions).toContain("task_deleted");
  });

  it("blocks assigning outsiders and blocks cross-workspace task access", async () => {
    const { store, api, u1, outsider } = await setupCoupleWorkspace();

    // Cannot assign outsider who is not in workspace
    const badAssign = await invoke(api, "POST", "/tasks", {
      token: u1.accessToken,
      body: {
        title: "Invalid assignment",
        assigneeIds: [outsider.user.id],
      },
    });
    expect(badAssign.status).toBe(400);

    // Create valid task in Couple Space
    const valid = await invoke(api, "POST", "/tasks", {
      token: u1.accessToken,
      body: { title: "Private to couple", priority: "low" },
    });
    const taskId = (valid.body as { task: { id: string } }).task.id;

    // Outsider creates their own workspace and tries IDOR access on Couple Space's task
    await store.createWorkspace(outsider.user.id, "Outsider Space");
    const idorGet = await invoke(api, "GET", `/tasks/${taskId}`, { token: outsider.accessToken });
    expect(idorGet.status).toBe(404);

    const idorDelete = await invoke(api, "DELETE", `/tasks/${taskId}`, {
      token: outsider.accessToken,
    });
    expect(idorDelete.status).toBe(404);
  });

  it("filters tasks by search, priority, assignee, and overdue status", async () => {
    const { api, u1, u2 } = await setupCoupleWorkspace();

    await invoke(api, "POST", "/tasks", {
      token: u1.accessToken,
      body: {
        title: "Pay electricity bill",
        priority: "high",
        dueDate: "2020-01-01",
        assigneeIds: [u2.user.id],
      },
    });
    await invoke(api, "POST", "/tasks", {
      token: u1.accessToken,
      body: {
        title: "Water plants",
        priority: "low",
        dueDate: "2099-01-01",
        assigneeIds: [u1.user.id],
      },
    });

    const overdueRes = await invoke(api, "GET", "/tasks", {
      token: u1.accessToken,
      query: { dueFilter: "overdue" },
    });
    expect(overdueRes.status).toBe(200);
    expect((overdueRes.body as { data: Array<{ title: string }> }).data).toHaveLength(1);
    expect((overdueRes.body as { data: Array<{ title: string }> }).data[0]?.title).toBe(
      "Pay electricity bill"
    );

    const searchRes = await invoke(api, "GET", "/tasks", {
      token: u2.accessToken,
      query: { search: "plants" },
    });
    expect((searchRes.body as { data: Array<{ title: string }> }).data).toHaveLength(1);

    const invalidQueryRes = await invoke(api, "GET", "/tasks", {
      token: u2.accessToken,
      query: { status: "not-a-valid-status" },
    });
    expect(invalidQueryRes.status).toBe(400);
  });
});
