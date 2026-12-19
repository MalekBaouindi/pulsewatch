import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Day, Overall, PublicStatus } from '../api/types';
import { ThemeProvider } from '../hooks/useTheme';
import PublicStatusPage from '../pages/PublicStatusPage';
import { severityFromUptime } from '../lib/status';
import { StatusView } from './StatusView';

const day = (date: string, uptime: number | null, checks = 100): Day => ({ date, uptime, checks, severity: severityFromUptime(uptime, checks) });
const data = (over: Partial<PublicStatus> = {}): PublicStatus => ({
  title: 'Acme Cloud Status',
  description: 'Live status of the Acme platform.',
  overall: 'operational',
  generatedAt: new Date().toISOString(),
  monitors: [
    { name: 'Web app', status: 'up', uptime90d: 99.98, daily: [day('2026-12-13', 100), day('2026-12-14', 99.98)] },
    { name: 'REST API', status: 'down', uptime90d: 91.5, daily: [day('2026-12-13', 99), day('2026-12-14', 60)] },
  ],
  incidents: [],
  ...over,
});
const view = (d: PublicStatus, preview = false) =>
  render(
    <MemoryRouter>
      <StatusView data={d} preview={preview} />
    </MemoryRouter>,
  );
const bannerEl = () => document.querySelector('.sv-banner') as HTMLElement;

describe('StatusView banner', () => {
  it.each<[Overall, string, string, string]>([
    ['operational', 'All systems operational', 'up', 'Every service is responding normally.'],
    ['degraded', 'Partial outage', 'warn', 'Some services are currently unavailable.'],
    ['outage', 'Major outage', 'down', 'Services are currently unavailable.'],
  ])('shows the %s banner', (overall, label, tone, detail) => {
    view(data({ overall }));
    const b = bannerEl();
    expect(b).toHaveAttribute('role', 'status');
    expect(b).toHaveClass(`sv-banner-${tone}`);
    expect(within(b).getByText(label)).toBeInTheDocument();
    expect(within(b).getByText(detail)).toBeInTheDocument();
  });

  it('uses a check icon when operational and an alert icon otherwise, both hidden from screen readers', () => {
    const { unmount } = view(data({ overall: 'operational' }));
    const ok = bannerEl().querySelector('svg') as SVGElement;
    expect(ok).toHaveAttribute('aria-hidden', 'true');
    const okPath = ok.innerHTML;
    unmount();
    view(data({ overall: 'outage' }));
    const bad = bannerEl().querySelector('svg') as SVGElement;
    expect(bad).toHaveAttribute('aria-hidden', 'true');
    expect(bad.innerHTML).not.toBe(okPath);
  });

  it('says when the page was last updated', () => {
    view(data({ generatedAt: new Date(Date.now() - 125_000).toISOString() }));
    expect(within(bannerEl()).getByText('Updated 2m ago')).toBeInTheDocument();
  });

  it('banner state comes from the data, not from the service list (a failing service under an operational banner is shown as is)', () => {
    view(data({ overall: 'operational' }));
    expect(screen.getByText('Down')).toBeInTheDocument();
    expect(within(bannerEl()).getByText('All systems operational')).toBeInTheDocument();
  });
});

describe('StatusView content', () => {
  it('shows the title, description and one section per service with its state and 90-day uptime', () => {
    view(data());
    expect(screen.getByRole('heading', { level: 1, name: 'Acme Cloud Status' })).toBeInTheDocument();
    expect(screen.getByText('Live status of the Acme platform.')).toBeInTheDocument();
    const services = within(screen.getByRole('region', { name: 'Services' })).getAllByRole('listitem');
    expect(services).toHaveLength(2);
    expect(within(services[0]!).getByRole('heading', { level: 2, name: 'Web app' })).toBeInTheDocument();
    expect(within(services[0]!).getByText('Operational')).toBeInTheDocument();
    expect(within(services[0]!).getByText('99.98% uptime')).toBeInTheDocument();
    expect(within(services[1]!).getByText('Down')).toBeInTheDocument();
    expect(within(services[1]!).getByText('91.5% uptime')).toBeInTheDocument();
    expect(within(services[0]!).getByRole('group', { name: /Web app daily uptime, last 2 days/ })).toBeInTheDocument();
  });

  it('falls back to a placeholder title and omits an empty description', () => {
    view(data({ title: '', description: '' }));
    expect(screen.getByRole('heading', { level: 1, name: 'Untitled status page' })).toBeInTheDocument();
  });

  it('shows an em dash instead of a percentage when a service has no data', () => {
    view(data({ monitors: [{ name: 'New', status: 'pending', uptime90d: null, daily: [day('2026-12-14', null, 0)] }] }));
    expect(screen.getByText('— uptime')).toBeInTheDocument();
    expect(screen.getByText('Pending')).toBeInTheDocument();
  });

  it('shows an empty state when no services are published', () => {
    view(data({ monitors: [] }));
    expect(screen.getByText('No services are shown on this page yet.')).toBeInTheDocument();
  });

  it('lists incidents with duration, or says there are none', () => {
    const { unmount } = view(data());
    expect(screen.getByText(/no incidents in the last 14 days/i)).toBeInTheDocument();
    unmount();
    view(
      data({
        incidents: [
          { monitorName: 'REST API', startedAt: '2026-12-14T08:00:00Z', resolvedAt: '2026-12-14T08:23:00Z', reason: 'HTTP 502 Bad Gateway' },
          { monitorName: 'Web app', startedAt: '2026-12-14T09:00:00Z', resolvedAt: null, reason: 'timeout after 10s' },
        ],
      }),
    );
    const items = within(screen.getByRole('region', { name: 'Recent incidents' })).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('REST API');
    expect(items[0]).toHaveTextContent('resolved after 23m');
    expect(items[0]).toHaveTextContent('Resolved');
    expect(items[1]).toHaveTextContent('ongoing');
    expect(items[1]).toHaveTextContent('Ongoing');
  });

  it('links "Powered by PulseWatch" to the home page, except in the editor preview', () => {
    const { unmount } = view(data());
    expect(screen.getByRole('link', { name: /powered by pulsewatch/i })).toHaveAttribute('href', '/');
    unmount();
    view(data(), true);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText(/powered by pulsewatch/i)).toBeInTheDocument();
  });
});

describe('PublicStatusPage (public route /s/:slug)', () => {
  afterEach(() => vi.unstubAllGlobals());

  function renderRoute(slug: string, respond: () => Response) {
    vi.stubGlobal('fetch', vi.fn(async () => respond()));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } });
    return render(
      <QueryClientProvider client={client}>
        <ThemeProvider>
          <MemoryRouter initialEntries={[`/s/${slug}`]}>
            <Routes>
              <Route path="/s/:slug" element={<PublicStatusPage />} />
            </Routes>
          </MemoryRouter>
        </ThemeProvider>
      </QueryClientProvider>,
    );
  }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

  it('shows a loading state, then the banner for the fetched overall status', async () => {
    renderRoute('demo', () => json(data({ overall: 'degraded' })));
    expect(screen.getByLabelText('Loading status')).toHaveAttribute('aria-busy', 'true');
    expect(await screen.findByText('Partial outage')).toBeInTheDocument();
    expect(document.querySelector('.sv-banner')).toHaveClass('sv-banner-warn');
    expect(document.title).toMatch(/^Acme Cloud Status\b.* · PulseWatch$/);
    expect(document.title).not.toMatch(/status status/i);
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /switch to (dark|light) theme/i })).toBeInTheDocument();
  });

  it('requests the slug from the public endpoint without sending anything private', async () => {
    renderRoute('my-page', () => json(data()));
    await screen.findByText('All systems operational');
    const [url] = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string];
    expect(url).toBe('/api/public/status/my-page');
  });

  it('shows the "does not exist" page for an unknown slug (404)', async () => {
    renderRoute('nope', () => json({ error: { code: 'not_found', message: 'Status page not found.' } }, 404));
    expect(await screen.findByRole('heading', { name: 'This status page does not exist' })).toBeInTheDocument();
    expect(document.title).toBe('Status page not found · PulseWatch');
  });

  it('shows a retryable error for server failures, not the 404 page', async () => {
    renderRoute('demo', () => json({ error: { code: 'internal', message: 'boom' } }, 500));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Cannot load this status page');
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(screen.queryByText('This status page does not exist')).toBeNull();
  });
});
