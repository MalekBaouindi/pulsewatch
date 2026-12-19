import { useEffect } from 'react';

export function useDocumentTitle(title: string | null | undefined) {
  useEffect(() => {
    document.title = title ? `${title} · PulseWatch` : 'PulseWatch · Open-source uptime monitoring & status pages';
  }, [title]);
}
