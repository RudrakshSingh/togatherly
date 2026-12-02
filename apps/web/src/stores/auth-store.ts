import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Profile, Workspace, WorkspaceMember, WorkspaceSummary } from "@togetherly/types";

interface AuthState {
  user: Profile | null;
  accessToken: string | null;
  workspace: Workspace | null;
  members: WorkspaceMember[];
  spaces: WorkspaceSummary[];
  activeSpaceId: string | null;
  hydrated: boolean;
  setSession: (payload: {
    user: Profile;
    accessToken: string;
    workspace?: Workspace | null;
    members?: WorkspaceMember[];
    spaces?: WorkspaceSummary[];
  }) => void;
  setUser: (user: Profile) => void;
  setWorkspaceState: (
    workspace: Workspace | null,
    members: WorkspaceMember[],
    spaces?: WorkspaceSummary[]
  ) => void;
  setSpaces: (spaces: WorkspaceSummary[]) => void;
  setActiveSpaceId: (spaceId: string | null) => void;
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
      spaces: [],
      activeSpaceId: null,
      hydrated: false,
      setSession: ({ user, accessToken, workspace, members, spaces }) =>
        set((state) => ({
          user,
          accessToken,
          workspace: workspace !== undefined ? workspace : state.workspace,
          members: members !== undefined ? members : state.members,
          spaces: spaces !== undefined ? spaces : state.spaces,
          activeSpaceId:
            workspace !== undefined ? (workspace?.id ?? null) : state.activeSpaceId,
        })),
      setUser: (user) => set({ user }),
      setWorkspaceState: (workspace, members, spaces) =>
        set((state) => ({
          workspace,
          members,
          activeSpaceId: workspace?.id ?? null,
          spaces: spaces !== undefined ? spaces : state.spaces,
        })),
      setSpaces: (spaces) => set({ spaces }),
      setActiveSpaceId: (activeSpaceId) => set({ activeSpaceId }),
      clearSession: () =>
        set({
          user: null,
          accessToken: null,
          workspace: null,
          members: [],
          spaces: [],
          activeSpaceId: null,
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
        spaces: state.spaces,
        activeSpaceId: state.activeSpaceId,
      }),
      onRehydrateStorage: () => (state) => {
        state?.setHydrated(true);
      },
    }
  )
);
