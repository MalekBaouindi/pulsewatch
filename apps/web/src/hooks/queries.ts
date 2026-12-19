import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '../api';
import type { Credentials, MonitorInput, MonitorPatch, Range, StatusPageInput, User } from '../api';

export const keys = {
  me: ['me'] as const,
  monitors: ['monitors'] as const,
  monitor: (id: string) => ['monitor', id] as const,
  series: (id: string, range: Range) => ['series', id, range] as const,
  daily: (id: string) => ['daily', id] as const,
  incidents: (id: string) => ['incidents', id] as const,
  statusPage: ['status-page'] as const,
  publicStatus: (slug: string) => ['public-status', slug] as const,
};

export const REFRESH_MS = 15_000;
export const PUBLIC_REFRESH_MS = 60_000;

/** Current user. `null` means signed out (a 401 is a normal answer, not an error). */
export function useMe() {
  return useQuery<User | null>({
    queryKey: keys.me,
    queryFn: async () => {
      try {
        return await api.me();
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return null;
        throw e;
      }
    },
    staleTime: 5 * 60_000,
    retry: false,
  });
}

export function useAuthMutations() {
  const qc = useQueryClient();
  const login = useMutation({
    mutationFn: (c: Credentials) => api.login(c),
    onSuccess: (u) => qc.setQueryData(keys.me, u),
  });
  const register = useMutation({
    mutationFn: (c: Credentials) => api.register(c),
    onSuccess: (u) => {
      qc.clear();
      qc.setQueryData(keys.me, u);
    },
  });
  const logout = useMutation({
    mutationFn: () => api.logout(),
    onSettled: () => {
      qc.clear();
      qc.setQueryData(keys.me, null);
    },
  });
  return { login, register, logout };
}

export function useMonitors() {
  return useQuery({ queryKey: keys.monitors, queryFn: () => api.listMonitors(), refetchInterval: REFRESH_MS });
}
export function useMonitor(id: string) {
  return useQuery({ queryKey: keys.monitor(id), queryFn: () => api.getMonitor(id), refetchInterval: REFRESH_MS, retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2 });
}
export function useSeries(id: string, range: Range, refetchMs: number | false = 60_000) {
  return useQuery({ queryKey: keys.series(id, range), queryFn: () => api.getSeries(id, range), refetchInterval: refetchMs, staleTime: 30_000 });
}
export function useDaily(id: string | undefined) {
  return useQuery({ queryKey: keys.daily(id ?? ''), queryFn: () => api.getDaily(id as string, 90), enabled: !!id, refetchInterval: 5 * 60_000, staleTime: 60_000 });
}
export function useIncidents(id: string) {
  return useQuery({ queryKey: keys.incidents(id), queryFn: () => api.getIncidents(id), refetchInterval: 60_000 });
}
export function useStatusPage() {
  return useQuery({
    queryKey: keys.statusPage,
    queryFn: async () => {
      try {
        return await api.getStatusPage();
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }
    },
    retry: false,
  });
}
export function usePublicStatus(slug: string) {
  return useQuery({
    queryKey: keys.publicStatus(slug),
    queryFn: () => api.getPublicStatus(slug),
    refetchInterval: PUBLIC_REFRESH_MS,
    retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2,
  });
}

export function useMonitorMutations() {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: keys.monitors });
  const create = useMutation({ mutationFn: (i: MonitorInput) => api.createMonitor(i), onSuccess: refresh });
  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: MonitorPatch }) => api.updateMonitor(id, patch),
    onSuccess: (m) => {
      qc.setQueryData(keys.monitor(m.id), m);
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.deleteMonitor(id),
    onSuccess: (_d, id) => {
      qc.removeQueries({ queryKey: keys.monitor(id) });
      void refresh();
      void qc.invalidateQueries({ queryKey: keys.statusPage });
    },
  });
  return { create, update, remove };
}

export function useSaveStatusPage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (i: StatusPageInput) => api.saveStatusPage(i),
    onSuccess: (p) => {
      qc.setQueryData(keys.statusPage, p);
      void qc.invalidateQueries({ queryKey: ['public-status'] });
    },
  });
}
