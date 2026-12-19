import { useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../api';
import type { Day, Monitor, PublicStatus, StatusPage } from '../api/types';
import { Icon } from '../components/Icon';
import { StatusView } from '../components/StatusView';
import { useToast } from '../components/Toast';
import { Button, ErrorState, Field, Input, Skeleton, StatusDot, Switch, Textarea } from '../components/ui';
import { keys, useMe, useMonitors, useSaveStatusPage, useStatusPage } from '../hooks/queries';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { averageUptime, computeOverall } from '../lib/status';
import { mapApiError, slugify, validateStatusPageForm } from '../lib/validation';
import type { FieldErrors } from '../lib/validation';

interface Form {
  slug: string;
  title: string;
  description: string;
  published: boolean;
  monitorIds: string[];
}

const EMPTY: Form = { slug: '', title: '', description: '', published: false, monitorIds: [] };
const toForm = (p: StatusPage): Form => ({ slug: p.slug, title: p.title, description: p.description ?? '', published: !!p.published, monitorIds: p.monitorIds ?? [] });

export default function StatusPageEditor() {
  useDocumentTitle('Status page');
  const toast = useToast();
  const me = useMe();
  const page = useStatusPage();
  const monitors = useMonitors();
  const save = useSaveStatusPage();

  const [form, setForm] = useState<Form>(EMPTY);
  const [saved, setSaved] = useState<Form | null>(null);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [server, setServer] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [slugEdited, setSlugEdited] = useState(false);
  const initialised = useRef(false);

  // fill the form once the page (or its absence) is known
  useEffect(() => {
    if (initialised.current || page.isPending || monitors.isPending) return;
    initialised.current = true;
    if (page.data) {
      const f = toForm(page.data);
      setForm(f);
      setSaved(f);
      setSlugEdited(true);
    } else {
      const prefix = slugify((me.data?.email ?? '').split('@')[0] ?? '');
      setForm({ ...EMPTY, title: 'Service status', slug: prefix.length >= 3 ? `${prefix}-status`.slice(0, 40) : '' });
    }
  }, [page.isPending, page.data, monitors.isPending, me.data]);

  const all = useMemo(() => monitors.data ?? [], [monitors.data]);
  const byId = useMemo(() => new Map(all.map((m) => [m.id, m])), [all]);
  const selected = form.monitorIds.map((id) => byId.get(id)).filter((m): m is Monitor => !!m);
  const unselected = all.filter((m) => !form.monitorIds.includes(m.id));

  const set = <K extends keyof Form>(k: K, v: Form[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setServer((s) => ({ ...s, [k]: '' }));
  };
  const move = (idx: number, dir: -1 | 1) =>
    setForm((f) => {
      const ids = [...f.monitorIds];
      const j = idx + dir;
      if (j < 0 || j >= ids.length) return f;
      [ids[idx], ids[j]] = [ids[j] as string, ids[idx] as string];
      return { ...f, monitorIds: ids };
    });
  const toggle = (id: string) => setForm((f) => ({ ...f, monitorIds: f.monitorIds.includes(id) ? f.monitorIds.filter((x) => x !== id) : [...f.monitorIds, id] }));

  const local = validateStatusPageForm(form);
  const err = (f: string): string | null => (touched[f] && local[f]) || server[f] || null;
  const dirty = saved == null || JSON.stringify(saved) !== JSON.stringify(form);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched({ slug: true, title: true, description: true });
    setFormError(null);
    setServer({});
    if (Object.keys(local).length) return;
    save.mutate(
      { slug: form.slug, title: form.title.trim(), description: form.description.trim(), published: form.published, monitorIds: form.monitorIds },
      {
        onSuccess: (p) => {
          const f = toForm(p);
          setForm(f);
          setSaved(f);
          toast.success(p.published ? 'Status page saved and published.' : 'Status page saved as a draft.');
        },
        onError: (ex) => {
          const m = mapApiError(ex, { slug_taken: 'slug' });
          setServer(m.fields);
          setFormError(m.form);
          if (ex instanceof ApiError && ex.code === 'slug_taken') setTouched((t) => ({ ...t, slug: true }));
          else toast.error('Could not save the status page.');
        },
      },
    );
  };

  // live preview data: same shape as the public endpoint, built from the form and the selected monitors' real daily data
  const dailyQueries = useQueries({
    queries: selected.map((m) => ({ queryKey: keys.daily(m.id), queryFn: () => api.getDaily(m.id, 90), staleTime: 60_000 })),
  });
  const preview: PublicStatus = useMemo(() => {
    const now = new Date().toISOString();
    return {
      title: form.title,
      description: form.description,
      overall: computeOverall(selected.map((m) => m.status)),
      generatedAt: now,
      monitors: selected.map((m, i) => {
        const daily: Day[] = dailyQueries[i]?.data ?? [];
        const avg = averageUptime(daily);
        return { name: m.name, status: m.status === 'paused' ? 'pending' : m.status, uptime90d: avg == null ? null : Math.round(avg * 100) / 100, daily };
      }),
      incidents: [],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form.title, form.description, selected.map((m) => `${m.id}:${m.status}`).join(','), dailyQueries.map((d) => d.dataUpdatedAt).join(',')]);

  if (page.isPending || monitors.isPending) {
    return (
      <div className="editor" aria-busy="true" aria-label="Loading status page settings">
        <Skeleton h={520} r={20} />
        <Skeleton h={520} r={20} />
      </div>
    );
  }
  if (monitors.isError || (page.isError && !page.data)) return <ErrorState title="Could not load your status page" onRetry={() => { void monitors.refetch(); void page.refetch(); }} />;

  const url = `${location.origin}/s/${form.slug || 'your-page'}`;
  const live = saved?.published && saved.slug;

  return (
    <div className="editor-wrap">
      <div className="page-head">
        <div>
          <h1>Status page</h1>
          <p className="muted">Share a clean public page with your users. Only the monitors you tick below are shown, and monitor URLs are never exposed.</p>
        </div>
        {live && (
          <Link to={`/s/${saved.slug}`} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-md">
            <Icon name="external" size={16} /> View public page
          </Link>
        )}
      </div>

      <div className="editor">
        <form className="card editor-form" onSubmit={submit} noValidate aria-label="Status page settings">
          {formError && (
            <p className="form-error" role="alert">
              <Icon name="alert" size={16} /> {formError}
            </p>
          )}
          <Field label="Page title" error={err('title')}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                value={form.title}
                maxLength={80}
                invalid={invalid}
                aria-describedby={describedBy}
                placeholder="Acme Cloud status"
                onChange={(e) => {
                  set('title', e.target.value);
                  if (!slugEdited && !saved) set('slug', slugify(e.target.value));
                }}
                onBlur={() => setTouched((t) => ({ ...t, title: true }))}
              />
            )}
          </Field>

          <Field label="Address" error={err('slug')} hint={<span className="mono break">{url}</span>}>
            {({ id, describedBy, invalid }) => (
              <div className={invalid ? 'slug-input invalid' : 'slug-input'}>
                <span className="slug-prefix mono" aria-hidden="true">
                  /s/
                </span>
                <input
                  id={id}
                  className="slug-field mono"
                  value={form.slug}
                  maxLength={40}
                  spellCheck={false}
                  autoCapitalize="none"
                  autoComplete="off"
                  aria-invalid={invalid || undefined}
                  aria-describedby={describedBy}
                  onChange={(e) => {
                    setSlugEdited(true);
                    set('slug', e.target.value.toLowerCase().replace(/\s+/g, '-'));
                  }}
                  onBlur={() => setTouched((t) => ({ ...t, slug: true }))}
                />
              </div>
            )}
          </Field>

          <Field label="Description" error={err('description')} hint={`${form.description.length}/280`}>
            {({ id, describedBy, invalid }) => (
              <Textarea id={id} rows={3} maxLength={300} value={form.description} invalid={invalid} aria-describedby={describedBy} placeholder="What this page covers. Optional." onChange={(e) => set('description', e.target.value)} onBlur={() => setTouched((t) => ({ ...t, description: true }))} />
            )}
          </Field>

          <Switch checked={form.published} onChange={(v) => set('published', v)} label="Published" description={form.published ? 'Anyone with the link can see this page.' : 'Draft: only you can see the preview. The public link returns 404.'} />

          <fieldset className="monitor-picker">
            <legend>
              Services shown <span className="faint">({selected.length} selected)</span>
            </legend>
            {all.length === 0 ? (
              <p className="muted small">
                You have no monitors yet. <Link to="/app">Add one first</Link>, then come back.
              </p>
            ) : (
              <>
                {selected.length > 0 && (
                  <ol className="pick-list" aria-label="Selected services, in display order">
                    {selected.map((m, i) => (
                      <li key={m.id} className="pick-row on">
                        <label className="pick-check">
                          <input type="checkbox" checked onChange={() => toggle(m.id)} />
                          <StatusDot status={m.status} size={9} />
                          <span className="truncate">{m.name}</span>
                        </label>
                        <span className="pick-order faint num" aria-hidden="true">
                          {i + 1}
                        </span>
                        <div className="pick-move">
                          <button type="button" className="icon-btn icon-btn-sm" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${m.name} up`}>
                            <Icon name="up" size={15} />
                          </button>
                          <button type="button" className="icon-btn icon-btn-sm" onClick={() => move(i, 1)} disabled={i === selected.length - 1} aria-label={`Move ${m.name} down`}>
                            <Icon name="down" size={15} />
                          </button>
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
                {unselected.length > 0 && (
                  <ul className="pick-list" aria-label="Available monitors">
                    {unselected.map((m) => (
                      <li key={m.id} className="pick-row">
                        <label className="pick-check">
                          <input type="checkbox" checked={false} onChange={() => toggle(m.id)} />
                          <StatusDot status={m.status} size={9} />
                          <span className="truncate">{m.name}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </fieldset>

          <div className="editor-actions">
            <Button type="submit" variant="primary" loading={save.isPending} disabled={!dirty && !save.isPending}>
              {saved ? 'Save changes' : 'Create status page'}
            </Button>
            {!dirty && saved && (
              <span className="faint small saved-note">
                <Icon name="check" size={14} /> All changes saved
              </span>
            )}
          </div>
        </form>

        <aside className="editor-preview" aria-label="Live preview">
          <div className="preview-chrome">
            <div className="preview-bar">
              <span className="preview-dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span className="preview-url mono truncate">{url.replace(/^https?:\/\//, '')}</span>
              <span className={form.published ? 'pill pill-up' : 'pill pill-draft'}>{form.published ? 'Published' : 'Draft'}</span>
            </div>
            <div className="preview-body">
              <StatusView data={preview} preview />
            </div>
          </div>
          <p className="faint small center">Live preview: updates as you type. Incidents appear once your monitors have some.</p>
        </aside>
      </div>
    </div>
  );
}
