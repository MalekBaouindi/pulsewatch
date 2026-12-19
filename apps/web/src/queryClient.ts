import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { ApiError } from './api/types';

function on401(error: unknown, client: QueryClient) {
  // the session expired while the app was open: drop the user so route guards redirect to /signin
  if (error instanceof ApiError && error.status === 401) client.setQueryData(['me'], null);
}

export function createQueryClient(): QueryClient {
  const client: QueryClient = new QueryClient({
    queryCache: new QueryCache({ onError: (e) => on401(e, client) }),
    mutationCache: new MutationCache({ onError: (e) => on401(e, client) }),
    defaultOptions: {
      queries: { retry: 1, refetchOnWindowFocus: true, staleTime: 5_000 },
    },
  });
  return client;
}
