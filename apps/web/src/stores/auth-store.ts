import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Profile, Workspace, WorkspaceMember } from "@togetherly/types";

interface AuthState {
  user: Profile | null;
  accessToken: string | null;
  workspace: Workspace | null;
  members: WorkspaceMember[];
  hydrated: boolean;
  setSession: (payload: {
    user: Profile;
    accessToken: string;
    workspace?: Workspace | null;
    members?: WorkspaceMember[];
  }) => void;
  setUser: (user: Profile) => void;
  setWorkspaceState: (workspace: Workspace | null, members: WorkspaceMember[]) => void;
  clearSession: () => void;
  setHydrated: (hydrated: boolean) => void;
}

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      accessToken: null,
      workspace: null,
      members: [],
      hydrated: false,
      setSession: ({ user, accessToken, workspace, members }) =>
        set((state) => ({
          user,
          accessToken,
          workspace: workspace !== undefined ? workspace : state.workspace,
          members: members !== undefined ? members : state.members,
        })),
      setUser: (user) => set({ user }),
      setWorkspaceState: (workspace, members) => set({ workspace, members }),
      clearSession: () =>
        set({
          user: null,
          accessToken: null,
          workspace: null,
          members: [],
        }),
      setHydrated: (hydrated) => set({ hydrated }),
    }),
    {
      name: "togetherly-auth-v1",
      partialize: (state) => ({
        user: state.user,
        accessToken: state.accessToken,
        workspace: state.workspace,
        members: state.members,
      }),
      onRehydrateStorage: () => (state) => {
        state?.setHydrated(true);
      },
    }
  )
);
