import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { ApiError, isMock } from '../api';
import { AuthLayout } from '../components/AuthLayout';
import { Icon } from '../components/Icon';
import { Button, Field, Input } from '../components/ui';
import { useAuthMutations, useMe } from '../hooks/queries';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { mapApiError, passwordStrength, validateEmail, validatePassword } from '../lib/validation';
import type { FieldErrors } from '../lib/validation';

export default function SignUp() {
  useDocumentTitle('Create your account');
  const me = useMe();
  const { register } = useAuthMutations();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [serverErrors, setServerErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  if (me.data) return <Navigate to="/app" replace />;

  const local: FieldErrors = {};
  const eErr = validateEmail(email);
  const pErr = validatePassword(password);
  if (eErr) local.email = eErr;
  if (pErr) local.password = pErr;
  const err = (f: string) => (touched[f] ? (local[f] ?? serverErrors[f] ?? null) : (serverErrors[f] ?? null));
  const strength = passwordStrength(password);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched({ email: true, password: true });
    setFormError(null);
    setServerErrors({});
    if (Object.keys(local).length) return;
    register.mutate(
      { email: email.trim(), password },
      {
        onSuccess: () => navigate('/app', { replace: true }),
        onError: (ex) => {
          if (ex instanceof ApiError && ex.status === 409) {
            setServerErrors({ email: 'An account with this email already exists. Try signing in instead.' });
            return;
          }
          const m = mapApiError(ex);
          setServerErrors(m.fields);
          setFormError(m.form);
        },
      },
    );
  };

  return (
    <AuthLayout
      title="Start monitoring in a minute"
      subtitle="Free and open source. No credit card, no trial clock."
      footer={
        <>
          Already have an account? <Link to="/signin">Sign in</Link>
        </>
      }
    >
      {isMock && (
        <p className="hint-box">
          <Icon name="zap" size={16} /> Demo mode: a new account starts empty so you can try the onboarding. <code>taken@example.com</code> simulates an existing account.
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
            <>
              <div className="pw-wrap">
                <Input id={id} type={show ? 'text' : 'password'} autoComplete="new-password" value={password} invalid={invalid} aria-describedby={`${describedBy ?? ''} ${id}-strength`.trim()} onChange={(e) => setPassword(e.target.value)} onBlur={() => password && setTouched((t) => ({ ...t, password: true }))} />
                <button type="button" className="icon-btn pw-toggle" onClick={() => setShow((v) => !v)} aria-pressed={show} aria-controls={id} aria-label="Show password" title="Show password">
                  <Icon name={show ? 'eyeOff' : 'eye'} size={18} />
                </button>
              </div>
              <div id={`${id}-strength`} className="strength" data-score={strength.score}>
                <div className="strength-bars" aria-hidden="true">
                  {[1, 2, 3, 4].map((n) => (
                    <i key={n} className={strength.score >= n ? 'on' : ''} />
                  ))}
                </div>
                <span className="small">{password ? strength.label : 'Use 10 or more characters. A short phrase works well.'}</span>
              </div>
            </>
          )}
        </Field>
        <Button type="submit" variant="primary" size="lg" loading={register.isPending} className="btn-block">
          Create account
        </Button>
        <p className="faint small center">Your password is hashed with Argon2 and never stored in plain text.</p>
      </form>
    </AuthLayout>
  );
}
