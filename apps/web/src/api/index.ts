import { httpApi } from './http';
import { mockApi } from './mock';
import type { Api } from './types';

export const isMock = import.meta.env.VITE_MOCK === '1';

/** In mock mode the whole API is served by an in-browser fake (see ./mock.ts). */
export const api: Api = isMock ? mockApi : httpApi;

export * from './types';
