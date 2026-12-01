import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';

export default function ResetPassword() {
  const navigate = useNavigate();
  const location = useLocation();
  const resetToken = location.state?.resetToken || '';
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  async function handleSubmit(event) {
    event.preventDefault(); setError(''); setSuccess('');
    if (!resetToken) {
      setError('Your password-reset verification has expired or is missing. Please request a new code.');
      return;
    }
    if (password.length < 8 || password.length > 128) {
      setError('Your password must be between 8 and 128 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const response = await apiFetch('/api/auth/reset-password', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resetToken, newPassword: password }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'Unable to reset your password.');
      setSuccess(result.message || 'Your password has been changed. Please sign in again.');
      window.setTimeout(() => navigate('/login', { replace: true }), 1200);
    } catch (err) {
      setError(err.message || 'Unable to reset your password.');
    } finally { setBusy(false); }
  }

  return (
    <main className="isats-auth-layout">
      <section className="isats-auth-visual isats-login-visual">
        <Link to="/" className="isats-auth-logo" aria-label="ISATS home">ISATS<span>.</span></Link>
        <div className="isats-auth-visual-copy">
          <span className="isats-auth-kicker">SECURE YOUR ACCOUNT</span>
          <h1>A fresh start.<br /><em>A stronger password.</em></h1>
          <p>Create a new password to protect your ISATS learning account.</p>
        </div>
        <div className="isats-auth-visual-footer"><span>INSTITUTE OF SKILL-BASED AESTHETIC & TRICHOLOGY SCIENCES</span><span>LEARN · PRACTICE · GROW</span></div>
      </section>
      <section className="isats-auth-form-side">
        <div className="isats-auth-form-wrap">
          <Link to="/" className="isats-auth-mobile-logo">ISATS<span>.</span></Link>
          <Link to="/login" className="isats-auth-back"><ArrowLeft size={15} /> Back to sign in</Link>
          <div className="isats-auth-heading">
            <h2>Set a new password</h2>
            <p>Choose a password you have not used for this account before.</p>
          </div>
          {error && <div className="auth-message auth-error" role="alert">{error}</div>}
          {success && <div className="auth-message auth-success" role="status">{success}</div>}
          <form onSubmit={handleSubmit} className="isats-auth-form">
            <div className="isats-auth-field">
              <label htmlFor="new-password">New password</label>
              <input id="new-password" type="password" autoComplete="new-password" placeholder="At least 8 characters"
                value={password} onChange={e => setPassword(e.target.value)} required minLength={8} maxLength={128} disabled={busy} />
            </div>
            <div className="isats-auth-field">
              <label htmlFor="confirm-new-password">Confirm new password</label>
              <input id="confirm-new-password" type="password" autoComplete="new-password" placeholder="Re-enter your password"
                value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} required minLength={8} maxLength={128} disabled={busy} />
            </div>
            <button className="isats-auth-submit" type="submit" disabled={busy || !resetToken}>
              {busy ? 'Updating password...' : <>Update password <ArrowRight size={17} /></>}
            </button>
          </form>
          <div className="isats-auth-security"><ShieldCheck size={16} /><span>Your password is securely hashed on the server.</span></div>
        </div>
      </section>
    </main>
  );
}
