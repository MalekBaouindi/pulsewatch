import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { Interval, Monitor } from '../api/types';
import { useMonitorMutations } from '../hooks/queries';
import { mapApiError, validateMonitorForm } from '../lib/validation';
import type { FieldErrors } from '../lib/validation';
import { Dialog } from './Dialog';
import { Icon } from './Icon';
import { useToast } from './Toast';
import { Button, Field, Input, Segmented } from './ui';

const INTERVALS: { value: Interval; label: string }[] = [
  { value: 60, label: '1 min' },
  { value: 300, label: '5 min' },
  { value: 600, label: '10 min' },
  { value: 1800, label: '30 min' },
];

interface Props {
  open: boolean;
  onClose: () => void;
  /** when given the dialog edits this monitor instead of creating one */
  monitor?: Monitor;
  prefill?: { name: string; url: string };
  onSaved?: (m: Monitor) => void;
}

export function MonitorFormDialog({ open, onClose, monitor, prefill, onSaved }: Props) {
  const { create, update } = useMonitorMutations();
  const toast = useToast();
  const editing = !!monitor;
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [interval, setIntervalSec] = useState<Interval>(300);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [server, setServer] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  // reset every time the dialog opens
  useEffect(() => {
    if (!open) return;
    setName(monitor?.name ?? prefill?.name ?? '');
    setUrl(monitor?.url ?? prefill?.url ?? '');
    setIntervalSec(((monitor?.intervalSeconds as Interval | undefined) ?? 300) as Interval);
    setTouched({});
    setServer({});
    setFormError(null);
  }, [open, monitor, prefill]);

  const local = validateMonitorForm({ name, url });
  const err = (f: string) => (touched[f] ? (local[f] ?? server[f] ?? null) : (server[f] ?? null));
  const pending = create.isPending || update.isPending;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched({ name: true, url: true });
    setServer({});
    setFormError(null);
    if (Object.keys(local).length) return;
    const body = { name: name.trim(), url: url.trim(), intervalSeconds: interval };
    const onError = (ex: unknown) => {
      const m = mapApiError(ex, { unsafe_target: 'url' });
      setServer(m.fields);
      setFormError(m.form);
    };
    if (monitor) {
      update.mutate(
        { id: monitor.id, patch: body },
        {
          onSuccess: (m) => {
            toast.success(`Saved changes to ${m.name}.`);
            onSaved?.(m);
            onClose();
          },
          onError,
        },
      );
    } else {
      create.mutate(body, {
        onSuccess: (m) => {
          toast.success(`Now monitoring ${m.name}. The first check runs within a minute.`);
          onSaved?.(m);
          onClose();
        },
        onError,
      });
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={editing ? 'Edit monitor' : 'Add a monitor'}
      description={editing ? 'Changes apply from the next check.' : 'PulseWatch will request this URL on a schedule and alert you in the dashboard when it fails.'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="monitor-form" variant="primary" loading={pending}>
            {editing ? 'Save changes' : 'Start monitoring'}
          </Button>
        </>
      }
    >
      <form id="monitor-form" onSubmit={submit} noValidate className="form">
        {formError && (
          <p className="form-error" role="alert">
            <Icon name="alert" size={16} /> {formError}
          </p>
        )}
        <Field label="Name" error={err('name')}>
          {({ id, describedBy, invalid }) => <Input id={id} value={name} maxLength={80} placeholder="Marketing site" invalid={invalid} aria-describedby={describedBy} onChange={(e) => setName(e.target.value)} onBlur={() => setTouched((t) => ({ ...t, name: true }))} />}
        </Field>
        <Field label="URL" error={err('url')} hint="Public http or https address. Private networks are blocked.">
          {({ id, describedBy, invalid }) => (
            <Input id={id} type="url" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://example.com" value={url} invalid={invalid} aria-describedby={describedBy} onChange={(e) => setUrl(e.target.value)} onBlur={() => setTouched((t) => ({ ...t, url: true }))} />
          )}
        </Field>
        <div className="field">
          <div className="field-head">
            <span id="interval-label">Check every</span>
          </div>
          <Segmented label="Check interval" value={interval} onChange={setIntervalSec} options={INTERVALS} />
        </div>
      </form>
    </Dialog>
  );
}
