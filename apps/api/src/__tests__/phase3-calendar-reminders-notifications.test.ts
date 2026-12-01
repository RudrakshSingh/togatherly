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

describe("Phase 3: Calendar, Reminders & Notifications", () => {
  it("manages shared calendar events, reminders, and user-scoped notification read/unread state", async () => {
    const store = new MemoryStore();
    const api = createApiHandler(store);

    const u1 = await store.register({
      email: "c1@example.com",
      password: "password123",
      displayName: "One",
    });
    const u2 = await store.register({
      email: "c2@example.com",
      password: "password123",
      displayName: "Two",
    });

    await store.createWorkspace(u1.user.id, "Calendar Space");
    const inv = await invoke(api, "POST", "/workspaces/invite-codes", { token: u1.accessToken });
    const code = (inv.body as { code: string }).code;
    await invoke(api, "POST", "/workspaces/join", { token: u2.accessToken, body: { code } });

    // Owner should have received a partner-joined notification
    const nList1 = await invoke(api, "GET", "/notifications", { token: u1.accessToken });
    expect(nList1.status).toBe(200);
    const items1 = (nList1.body as { data: Array<{ id: string; isRead: boolean }> }).data;
    expect(items1.length).toBeGreaterThanOrEqual(1);
    const firstNotifId = items1[0]!.id;
    expect(items1[0]!.isRead).toBe(false);

    // Partner 2 cannot mark Partner 1's notification read
    const crossNotif = await invoke(api, "PATCH", `/notifications/${firstNotifId}/read`, {
      token: u2.accessToken,
      body: { isRead: true },
    });
    expect(crossNotif.status).toBe(404);

    // Partner 1 toggles read & unread
    const markRead = await invoke(api, "PATCH", `/notifications/${firstNotifId}/read`, {
      token: u1.accessToken,
      body: { isRead: true },
    });
    expect(markRead.status).toBe(200);
    expect((markRead.body as { notification: { isRead: boolean } }).notification.isRead).toBe(true);

    const markUnread = await invoke(api, "PATCH", `/notifications/${firstNotifId}/read`, {
      token: u1.accessToken,
      body: { isRead: false },
    });
    expect((markUnread.body as { notification: { isRead: boolean } }).notification.isRead).toBe(false);

    // Calendar Event CRUD + merged task due dates
    const evRes = await invoke(api, "POST", "/calendar/events", {
      token: u1.accessToken,
      body: {
        title: "Anniversary Dinner",
        eventDate: "2026-12-14",
        startTime: "20:00",
        location: "Olive Bistro",
      },
    });
    expect(evRes.status).toBe(201);
    const eventId = (evRes.body as { event: { id: string } }).event.id;

    await invoke(api, "POST", "/tasks", {
      token: u2.accessToken,
      body: { title: "Buy flowers", dueDate: "2026-12-14" },
    });

    const calRes = await invoke(api, "GET", "/calendar", {
      token: u2.accessToken,
      query: { from: "2026-12-01", to: "2026-12-31" },
    });
    expect(calRes.status).toBe(200);
    expect((calRes.body as { events: unknown[]; tasks: unknown[] }).events).toHaveLength(1);
    expect((calRes.body as { events: unknown[]; tasks: unknown[] }).tasks).toHaveLength(1);

    // Reminder CRUD + read-all
    const remRes = await invoke(api, "POST", "/reminders", {
      token: u1.accessToken,
      body: {
        title: "Pick up cake",
        remindAt: "2026-12-14T16:00:00Z",
      },
    });
    expect(remRes.status).toBe(201);

    const readAll = await invoke(api, "POST", "/notifications/read-all", {
      token: u1.accessToken,
    });
    expect(readAll.status).toBe(200);
    expect((readAll.body as { updatedCount: number }).updatedCount).toBeGreaterThanOrEqual(2);

    const delEv = await invoke(api, "DELETE", `/calendar/events/${eventId}`, {
      token: u2.accessToken,
    });
    expect(delEv.status).toBe(200);
  });
});
