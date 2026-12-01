# Togetherly — Product Requirements Document (PRD)

**Tagline:** *A little space to organize life together.*  
**Target Users:** Exactly two partners sharing one private workspace (no hardcoded user identities; each person registers their own account and display name).  
**Total Infrastructure Budget:** ₹0 (100% free-tier compatible).

## Core Capabilities
1. **Authentication & Profile:** Email/password registration, login, logout, password reset via Supabase Auth, display name & avatar management, protected application routes.
2. **Two-Person Workspace:** Create a shared workspace, generate single-use 6-digit invite codes (24-hour expiry, SHA-256 hashed, brute-force rate-limited), and join atomically with strict 2-member cap and equal permissions.
3. **Task Management:** Create, edit, delete, complete/reopen, assign to either or both members, set due date/time, priority (`low`, `medium`, `high`), category, description, notes, recurring schedule config (stored metadata), comments, search, filters, and sorting.
4. **Dashboard:** Personalized greeting, current date, overdue alert, today's tasks, upcoming tasks, recently completed tasks, shared progress bar, weekly productivity summary, and activity feed.
5. **Calendar:** Monthly calendar, weekly agenda, and daily schedule merging shared events and tasks with due dates.
6. **Reminders & Notifications:** Task-linked or standalone reminders, in-app notification history with read/unread state, browser Notification API support when permitted while the app is open, and honest disclosure of closed-browser limitations.
7. **Activity & Analytics:** Shared workspace activity audit trail and responsive Recharts analytics (weekly completions vs. created, priority breakdown, completion rate).
8. **PWA:** Installable manifest, service worker offline shell, and mobile-first (360px+) bottom navigation.
