import { create } from 'zustand';
import type { SessionUser } from '@/lib/api';

interface AuthState {
  user: SessionUser | null;
  ready: boolean;
  set: (user: SessionUser | null) => void;
}

export const useAuth = create<AuthState>((set) => ({
  user: null,
  ready: false,
  set: (user) => set({ user, ready: true }),
}));
