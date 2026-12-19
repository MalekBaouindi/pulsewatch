import { useParams } from 'react-router-dom';
import { ApiError } from '../api';
import { StatusView } from '../components/StatusView';
import { ThemeToggle } from '../components/ThemeToggle';
import { ErrorState, Skeleton } from '../components/ui';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { usePublicStatus } from '../hooks/queries';
import NotFound from './NotFound';

export default function PublicStatusPage() {
  const { slug = '' } = useParams();
  const q = usePublicStatus(slug);
  useDocumentTitle(q.data ? q.data.title : 'Status');

  if (q.isError && q.error instanceof ApiError && q.error.status === 404) return <NotFound statusPage />;

  return (
    <div className="public">
      <div className="public-toggle">
        <ThemeToggle />
      </div>
      <main id="main" className="public-main" tabIndex={-1}>
        {q.isPending && (
          <div className="sv" aria-busy="true" aria-label="Loading status">
            <Skeleton w="55%" h={34} r={10} />
            <Skeleton h={78} r={16} className="mt" />
            <Skeleton h={220} r={16} className="mt" />
          </div>
        )}
        {q.isError && !(q.error instanceof ApiError && q.error.status === 404) && <ErrorState title="Cannot load this status page" message="Please try again in a moment." onRetry={() => void q.refetch()} />}
        {q.data && <StatusView data={q.data} />}
      </main>
    </div>
  );
}
