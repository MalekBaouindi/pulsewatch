import { Spinner } from './ui';

export function PageLoader() {
  return (
    <div className="page-loader">
      <Spinner label="Loading page" />
    </div>
  );
}
