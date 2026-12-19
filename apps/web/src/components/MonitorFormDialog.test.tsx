import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/types';
import type { Monitor } from '../api/types';

const { createMonitor, updateMonitor } = vi.hoisted(() => ({ createMonitor: vi.fn(), updateMonitor: vi.fn() }));
vi.mock('../api', async (orig) => ({ ...(await orig<Record<string, unknown>>()), api: { createMonitor, updateMonitor } }));

import { MonitorFormDialog } from './MonitorFormDialog';
import { ToastProvider } from './Toast';

const saved = (over: Partial<Monitor> = {}): Monitor => ({ id: 'm1', name: 'Marketing site', url: 'https://example.com', intervalSeconds: 300, paused: false, status: 'pending', createdAt: '2026-12-14T00:00:00Z', ...over });

function setup(props: Partial<React.ComponentProps<typeof MonitorFormDialog>> = {}) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <ToastProvider>{children}</ToastProvider>
    </QueryClientProvider>
  );
  const utils = render(<MonitorFormDialog open onClose={onClose} onSaved={onSaved} {...props} />, { wrapper });
  return { ...utils, onClose, onSaved, user: userEvent.setup() };
}
const nameInput = () => screen.getByLabelText('Name');
const urlInput = () => screen.getByLabelText('URL');
const submitBtn = (label = 'Start monitoring') => screen.getByRole('button', { name: label });

beforeEach(() => {
  createMonitor.mockReset();
  updateMonitor.mockReset();
});

describe('MonitorFormDialog: create', () => {
  it('opens as an accessible modal dialog with focus on the first field', () => {
    setup();
    const dlg = screen.getByRole('dialog', { name: 'Add a monitor' });
    expect(dlg).toHaveAttribute('aria-modal', 'true');
    expect(dlg).toHaveAccessibleDescription(/request this url on a schedule/i);
    expect(nameInput()).toHaveFocus();
  });

  it('renders nothing when closed', () => {
    setup({ open: false });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('defaults to a 5 minute interval and lets the user choose another', async () => {
    const { user } = setup();
    expect(screen.getByRole('radio', { name: '5 min' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: '1 min' }));
    expect(screen.getByRole('radio', { name: '1 min' })).toBeChecked();
    expect(screen.getByRole('radio', { name: '5 min' })).not.toBeChecked();
  });

  it('shows no errors before the user has interacted', () => {
    setup();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows required-field errors on submit and does not call the API', async () => {
    const { user } = setup();
    await user.click(submitBtn());
    expect(within(screen.getByLabelText('Name').closest('.field') as HTMLElement).getByRole('alert')).toHaveTextContent('Give it a name.');
    expect(within(screen.getByLabelText('URL').closest('.field') as HTMLElement).getByRole('alert')).toHaveTextContent('Enter the URL to monitor.');
    expect(nameInput()).toHaveAttribute('aria-invalid', 'true');
    expect(urlInput()).toHaveAttribute('aria-invalid', 'true');
    expect(nameInput()).toHaveAccessibleDescription('Give it a name.');
    expect(createMonitor).not.toHaveBeenCalled();
  });

  it('validates a field when it loses focus', async () => {
    const { user } = setup();
    await user.type(urlInput(), 'example.com');
    await user.click(nameInput()); // moving focus away blurs the URL field
    expect(urlInput()).toHaveAccessibleDescription(/full url such as https:\/\/example\.com/i);
  });

  it('rejects non-http protocols', async () => {
    const { user } = setup();
    await user.type(nameInput(), 'x');
    await user.type(urlInput(), 'ftp://example.com');
    await user.click(submitBtn());
    expect(await screen.findByText(/only http:\/\/ and https:\/\//i)).toBeInTheDocument();
    expect(createMonitor).not.toHaveBeenCalled();
  });

  it('clears the error as soon as the value becomes valid', async () => {
    const { user } = setup();
    await user.click(submitBtn());
    await user.type(nameInput(), 'API');
    expect(screen.queryByText('Give it a name.')).toBeNull();
  });

  it('keeps the hint on the URL field until there is an error', () => {
    setup();
    expect(urlInput()).toHaveAccessibleDescription(/public http or https address/i);
  });

  it('sends trimmed values, closes, toasts and reports the saved monitor', async () => {
    createMonitor.mockResolvedValue(saved({ name: 'My API' }));
    const { user, onClose, onSaved } = setup();
    await user.type(nameInput(), '  My API  ');
    await user.type(urlInput(), ' https://api.example.com/health ');
    await user.click(screen.getByRole('radio', { name: '10 min' }));
    await user.click(submitBtn());
    await waitFor(() => expect(createMonitor).toHaveBeenCalledTimes(1));
    expect(createMonitor.mock.calls[0]![0]).toEqual({ name: 'My API', url: 'https://api.example.com/health', intervalSeconds: 600 });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ name: 'My API' }));
    expect(await screen.findByText(/now monitoring my api/i)).toBeInTheDocument();
  });

  it('disables the submit button and marks it busy while the request is in flight', async () => {
    let resolve!: (m: Monitor) => void;
    createMonitor.mockReturnValue(new Promise<Monitor>((r) => (resolve = r)));
    const { user } = setup();
    await user.type(nameInput(), 'A');
    await user.type(urlInput(), 'https://a.dev');
    await user.click(submitBtn());
    await waitFor(() => expect(submitBtn()).toBeDisabled());
    expect(submitBtn()).toHaveAttribute('aria-busy', 'true');
    resolve(saved());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeInTheDocument());
  });

  it('prefills name and url', () => {
    setup({ prefill: { name: 'Docs', url: 'https://docs.dev' } });
    expect(nameInput()).toHaveValue('Docs');
    expect(urlInput()).toHaveValue('https://docs.dev');
  });

  it('Cancel and Escape both close without saving', async () => {
    const { user, onClose } = setup();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(createMonitor).not.toHaveBeenCalled();
  });
});

describe('MonitorFormDialog: server errors', () => {
  async function submitWith(err: ApiError) {
    createMonitor.mockRejectedValue(err);
    const ctx = setup();
    await ctx.user.type(nameInput(), 'Internal');
    await ctx.user.type(urlInput(), 'https://example.com');
    await ctx.user.click(submitBtn());
    await waitFor(() => expect(createMonitor).toHaveBeenCalled());
    return ctx;
  }

  it('maps unsafe_target onto the URL field and keeps the dialog open', async () => {
    const { onClose, onSaved } = await submitWith(new ApiError(400, 'unsafe_target', 'That address resolves to a private or internal network.'));
    const field = urlInput().closest('.field') as HTMLElement;
    expect(await within(field).findByRole('alert')).toHaveTextContent('private or internal network');
    expect(urlInput()).toHaveAttribute('aria-invalid', 'true');
    expect(urlInput()).toHaveAccessibleDescription(/private or internal network/);
    // the problem belongs to the field, so there is no form-level banner
    expect(document.querySelector('.form-error')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('shows limit_reached as a form-level alert, not on a field', async () => {
    await submitWith(new ApiError(409, 'limit_reached', 'You have reached the limit of 20 monitors. Delete one to add another.'));
    const banner = await waitFor(() => {
      const el = document.querySelector('.form-error') as HTMLElement | null;
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    expect(banner).toHaveAttribute('role', 'alert');
    expect(banner).toHaveTextContent('limit of 20 monitors');
    expect(nameInput()).not.toHaveAttribute('aria-invalid');
    expect(urlInput()).not.toHaveAttribute('aria-invalid');
  });

  it('maps validation_error fields (name and url) onto their inputs', async () => {
    await submitWith(new ApiError(400, 'validation_error', 'Invalid input.', { name: 'Name must be 1 to 80 characters.', url: 'Only http and https URLs can be monitored.' }));
    expect(await screen.findByText('Name must be 1 to 80 characters.')).toBeInTheDocument();
    expect(screen.getByText('Only http and https URLs can be monitored.')).toBeInTheDocument();
    expect(nameInput()).toHaveAttribute('aria-invalid', 'true');
    expect(document.querySelector('.form-error')).toBeNull();
  });

  it('shows network failures as a form-level message', async () => {
    await submitWith(new ApiError(0, 'network_error', 'Cannot reach the server. Check your connection and try again.'));
    expect(await screen.findByText(/cannot reach the server/i)).toBeInTheDocument();
  });

  it('shows a generic message for unexpected (non-API) errors', async () => {
    createMonitor.mockRejectedValue(new Error('boom'));
    const { user } = setup();
    await user.type(nameInput(), 'A');
    await user.type(urlInput(), 'https://a.dev');
    await user.click(submitBtn());
    expect(await screen.findByText(/something went wrong/i)).toBeInTheDocument();
  });

  it('clears the previous server error when submitting again', async () => {
    createMonitor.mockRejectedValueOnce(new ApiError(409, 'limit_reached', 'Limit hit.')).mockResolvedValueOnce(saved());
    const { user, onClose } = setup();
    await user.type(nameInput(), 'A');
    await user.type(urlInput(), 'https://a.dev');
    await user.click(submitBtn());
    expect(await screen.findByText('Limit hit.')).toBeInTheDocument();
    await user.click(submitBtn());
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(screen.queryByText('Limit hit.')).toBeNull();
  });
});

describe('MonitorFormDialog: edit', () => {
  const existing = saved({ name: 'Public API', url: 'https://api.acme.dev', intervalSeconds: 60 });

  it('is titled "Edit monitor" and loads the current values', () => {
    setup({ monitor: existing });
    expect(screen.getByRole('dialog', { name: 'Edit monitor' })).toBeInTheDocument();
    expect(nameInput()).toHaveValue('Public API');
    expect(urlInput()).toHaveValue('https://api.acme.dev');
    expect(screen.getByRole('radio', { name: '1 min' })).toBeChecked();
    expect(submitBtn('Save changes')).toBeInTheDocument();
  });

  it('sends a patch for this monitor id and toasts the result', async () => {
    updateMonitor.mockResolvedValue({ ...existing, name: 'Public API v2' });
    const { user, onClose, onSaved } = setup({ monitor: existing });
    await user.clear(nameInput());
    await user.type(nameInput(), 'Public API v2');
    await user.click(submitBtn('Save changes'));
    await waitFor(() => expect(updateMonitor).toHaveBeenCalledWith('m1', { name: 'Public API v2', url: 'https://api.acme.dev', intervalSeconds: 60 }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalled();
    expect(await screen.findByText(/saved changes to public api v2/i)).toBeInTheDocument();
    expect(createMonitor).not.toHaveBeenCalled();
  });

  it('maps unsafe_target to the URL field when editing too', async () => {
    updateMonitor.mockRejectedValue(new ApiError(400, 'unsafe_target', 'Private address.'));
    const { user } = setup({ monitor: existing });
    await user.click(submitBtn('Save changes'));
    expect(await within(urlInput().closest('.field') as HTMLElement).findByRole('alert')).toHaveTextContent('Private address.');
  });
});
