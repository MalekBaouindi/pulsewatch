import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { isMock } from '../api';
import { AuthLayout } from '../components/AuthLayout';
import { Icon } from '../components/Icon';
import { Button, Field, Input } from '../components/ui';
import { useAuthMutations, useMe } from '../hooks/queries';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { mapApiError, validateEmail } from '../lib/validation';
import type { FieldErrors } from '../lib/validation';

export default function SignIn() {
  useDocumentTitle('Sign in');
  const me = useMe();
  const { login } = useAuthMutations();
  const navigate = useNavigate();
  const loc = useLocation();
  const from = (loc.state as { from?: string } | null)?.from ?? '/app';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  if (me.data) return <Navigate to="/app" replace />;

  const local: FieldErrors = {};
  const eErr = validateEmail(email);
  if (eErr) local.email = eErr;
  if (!password) local.password = 'Enter your password.';
  const err = (f: string) => (touched[f] ? (local[f] ?? serverErrors[f] ?? null) : (serverErrors[f] ?? null));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched({ email: true, password: true });
    setFormError(null);
    setServerErrors({});
    if (Object.keys(local).length) return;
    login.mutate(
      { email: email.trim(), password },
      {
        onSuccess: () => navigate(from, { replace: true }),
        onError: (ex) => {
          const m = mapApiError(ex);
          setServerErrors(m.fields);
          setFormError(m.form);
        },
      },
    );
  };

  return (
    <AuthLayout
      title="Welcome back"
      subtitle="Sign in to see how your services are doing."
      footer={
        <>
          New to PulseWatch? <Link to="/signup">Create an account</Link>
        </>
      }
    >
      {isMock && (
        <p className="hint-box">
          <Icon name="zap" size={16} /> Demo mode: any email and password signs you in, with sample data ready to explore.
        </p>
      )}
      <form onSubmit={submit} noValidate className="form">
        {formError && (
          <p className="form-error" role="alert">
            <Icon name="alert" size={16} /> {formError}
          </p>
        )}
        <Field label="Email" error={err('email')}>
          {({ id, describedBy, invalid }) => (
            <Input id={id} type="email" autoComplete="email" inputMode="email" placeholder="you@company.com" value={email} invalid={invalid} aria-describedby={describedBy} onChange={(e) => setEmail(e.target.value)} onBlur={() => email && setTouched((t) => ({ ...t, email: true }))} />
          )}
        </Field>
        <Field
          label="Password"
          error={err('password')}
        >
          {({ id, describedBy, invalid }) => (
            <div className="pw-wrap">
                <Input id={id} type={show ? 'text' : 'password'} autoComplete="current-password" value={password} invalid={invalid} aria-describedby={describedBy} onChange={(e) => setPassword(e.target.value)} onBlur={() => password && setTouched((t) => ({ ...t, password: true }))} />
                <button type="button" className="icon-btn pw-toggle" onClick={() => setShow((v) => !v)} aria-pressed={show} aria-controls={id} aria-label="Show password" title="Show password">
                  <Icon name={show ? 'eyeOff' : 'eye'} size={18} />
                </button>
              </div>
          )}
        </Field>
        <Button type="submit" variant="primary" size="lg" loading={login.isPending} className="btn-block">
          Sign in
        </Button>
      </form>
    </AuthLayout>
  );
}
