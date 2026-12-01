import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiFetch } from './api';

export default function ForgotPassword() {
  const navigate = useNavigate();
  const [step, setStep] = useState('email');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function requestOtp(event) {
    event.preventDefault();
    setError(''); setMessage(''); setBusy(true);
    try {
      const response = await apiFetch('/api/auth/forgot-password', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase() }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Unable to process your request.');
      setMessage(result.message || 'If an account exists for this email, a verification code has been sent.');
      setStep('otp');
    } catch (err) {
      setError(err.message || 'Unable to send verification code.');
    } finally { setBusy(false); }
  }

  async function verifyOtp(event) {
    event.preventDefault();
    setError(''); setBusy(true);
    try {
      const response = await fetch('/api/auth/verify-reset-otp', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase(), otp: otp.trim() }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'The verification code is invalid or expired.');
      if (!result.resetToken) throw new Error('The server did not return password-reset authorization.');
      navigate('/reset-password', { replace: true, state: { resetToken: result.resetToken } });
    } catch (err) {
      setError(err.message || 'Unable to verify the code.');
    } finally { setBusy(false); }
  }

  return (
    <main className="isats-auth-layout">
      <section className="isats-auth-visual isats-login-visual">
        <Link to="/" className="isats-auth-logo" aria-label="ISATS home">ISATS<span>.</span></Link>
        <div className="isats-auth-visual-copy">
          <span className="isats-auth-kicker">ACCOUNT RECOVERY</span>
          <h1>Get back<br /><em>to learning.</em></h1>
          <p>Verify your email address to securely reset your ISATS account password.</p>
        </div>
        <div className="isats-auth-visual-footer"><span>INSTITUTE OF SKILL-BASED AESTHETIC & TRICHOLOGY SCIENCES</span><span>LEARN · PRACTICE · GROW</span></div>
      </section>
      <section className="isats-auth-form-side">
        <div className="isats-auth-form-wrap">
          <Link to="/" className="isats-auth-mobile-logo">ISATS<span>.</span></Link>
          <Link to="/login" className="isats-auth-back"><ArrowLeft size={15} /> Back to sign in</Link>
          <div className="isats-auth-heading">
            <h2>{step === 'email' ? 'Forgot password?' : 'Verify your email'}</h2>
            <p>{step === 'email' ? 'Enter the email address associated with your ISATS account.' : `Enter the six-digit code sent to ${email}.`}</p>
          </div>
          {error && <div className="auth-message auth-error" role="alert">{error}</div>}
          {message && <div className="auth-message auth-success" role="status">{message}</div>}
          {step === 'email' ? (
            <form onSubmit={requestOtp} className="isats-auth-form">
              <div className="isats-auth-field">
                <label htmlFor="recovery-email">Email address</label>
                <input id="recovery-email" type="email" autoComplete="email" placeholder="you@example.com"
                  value={email} onChange={e => setEmail(e.target.value)} required maxLength={254} disabled={busy} />
              </div>
              <button className="isats-auth-submit" type="submit" disabled={busy}>
                {busy ? 'Sending code...' : <>Send verification code <ArrowRight size={17} /></>}
              </button>
            </form>
          ) : (
            <form onSubmit={verifyOtp} className="isats-auth-form">
              <div className="isats-auth-field">
                <label htmlFor="recovery-otp">6-digit verification code</label>
                <input id="recovery-otp" type="text" inputMode="numeric" autoComplete="one-time-code"
                  placeholder="Enter 6-digit code" value={otp}
                  onChange={e => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  pattern="[0-9]{6}" minLength={6} maxLength={6} required disabled={busy} />
              </div>
              <button className="isats-auth-submit" type="submit" disabled={busy || otp.length !== 6}>
                {busy ? 'Verifying...' : <>Verify code <ArrowRight size={17} /></>}
              </button>
              <button className="isats-auth-google" type="button" disabled={busy}
                onClick={() => { setStep('email'); setOtp(''); setMessage(''); setError(''); }}>
                Change email address
              </button>
            </form>
          )}
          <div className="isats-auth-security"><ShieldCheck size={16} /><span>Verification codes expire and can only be used once.</span></div>
        </div>
      </section>
    </main>
  );
}
