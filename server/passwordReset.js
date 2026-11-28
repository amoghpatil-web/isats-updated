
import crypto from 'node:crypto';
import { authPool } from './db.js';
import { config } from './config.js';
import { hashPassword, hashToken } from './auth.js';

const GENERIC_MESSAGE =
  'If an account exists for this email, a verification code has been sent.';

const OTP_TTL_MS = 5 * 60 * 1000;
const RESET_TOKEN_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const MAX_REQUESTS_PER_IP = 10;
const IP_WINDOW_MS = 15 * 60 * 1000;

const ipBuckets = new Map();

function normalizeEmail(value) {
  return typeof value === 'string'
    ? value.trim().toLowerCase()
    : '';
}

function isValidEmail(email) {
  return email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function otpDigest(otp) {
  return crypto
    .createHmac('sha256', config.passwordReset.secret)
    .update(otp)
    .digest('hex');
}

function safeHexEqual(left, right) {
  if (
    typeof left !== 'string' ||
    typeof right !== 'string' ||
    !/^[a-f0-9]{64}$/i.test(left) ||
    !/^[a-f0-9]{64}$/i.test(right)
  ) {
    return false;
  }

  return crypto.timingSafeEqual(
    Buffer.from(left, 'hex'),
    Buffer.from(right, 'hex')
  );
}

function rateLimitKey(req) {
  return req.socket?.remoteAddress || 'unknown';
}

function allowRequest(req) {
  const now = Date.now();
  const key = rateLimitKey(req);

  let bucket = ipBuckets.get(key);

  if (!bucket || now - bucket.startedAt >= IP_WINDOW_MS) {
    bucket = { startedAt: now, count: 0 };
    ipBuckets.set(key, bucket);
  }

  bucket.count += 1;

  if (ipBuckets.size > 10000) {
    for (const [bucketKey, value] of ipBuckets) {
      if (now - value.startedAt >= IP_WINDOW_MS) {
        ipBuckets.delete(bucketKey);
      }

      if (ipBuckets.size <= 8000) break;
    }
  }

  return bucket.count <= MAX_REQUESTS_PER_IP;
}

function isConfigured() {
  return (
    typeof config.passwordReset.secret === 'string' &&
    config.passwordReset.secret.length >= 32 &&
    Boolean(config.passwordReset.resendApiKey) &&
    Boolean(config.passwordReset.fromEmail)
  );
}

// --------------------------------------------------
// SEND OTP EMAIL THROUGH RESEND
// --------------------------------------------------

async function sendOtpEmail(email, otp) {
  const response = await fetch(
    'https://api.resend.com/emails',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.passwordReset.resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: config.passwordReset.fromEmail,
        to: [email],
        subject: 'Your ISATS password reset code',

        text: `Your ISATS password reset code is ${otp}. It expires in 5 minutes. If you did not request this, ignore this email.`,

        html: `
          <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;color:#172033">
            <h2>Reset your ISATS password</h2>
            <p>Use the verification code below to reset your password.</p>

            <div style="font-size:30px;font-weight:700;letter-spacing:8px;padding:18px 0">
              ${otp}
            </div>

            <p>This code expires in 5 minutes.</p>
            <p>You have up to 5 attempts.</p>
            <p>If you did not request a password reset, ignore this email.</p>
          </div>
        `,
      }),
      signal: AbortSignal.timeout(10000),
    }
  );

  const responseBody = await response.json().catch(()=> ({}));

  if (!response.ok) {
    console.error('Resend API error: ',{
      status:response.status,
      body: responseBody,
    });

    throw new Error(
      `Resend rejected email: HTTP ${response.status} - ${
        responseBody.message || JSON.stringify(responseBody)
      }`
    );
  }

 console.log('Resend accepted email:', responseBody.id);
 return responseBody;

 
}

// --------------------------------------------------
// 1. FORGOT PASSWORD - GENERATE AND SEND OTP
// --------------------------------------------------

async function forgotPassword(req, res, readJson, sendJson) {
  if (!allowRequest(req)) {
    sendJson(res, 429, {
      ok: false,
      error: 'Too many requests. Try again later.',
    });
    return;
  }

  if (!isConfigured()) {
    sendJson(res, 503, {
      ok: false,
      error: 'Password reset email is temporarily unavailable.',
    });
    return;
  }

  const body = await readJson(req);
  const email = normalizeEmail(body.email);

  if (!isValidEmail(email)) {
    sendJson(res, 400, {
      ok: false,
      error: 'Enter a valid email address.',
    });
    return;
  }

  // Only active accounts with a password identity.
  const account = await authPool.query(
    `SELECT u.id AS user_id
       FROM users u
       JOIN auth_identities i
         ON i.user_id = u.id
        AND i.provider = 'password'
      WHERE LOWER(u.email) = $1
        AND u.account_status = 'active'
      LIMIT 1`,
    [email]
  );

  if (!account.rowCount) {
    sendJson(res, 200, {
      ok: true,
      message: GENERIC_MESSAGE,
    });
    return;
  }

  const userId = account.rows[0].user_id;

  const otp = String(
    crypto.randomInt(0, 1000000)
  ).padStart(6, '0');

  const digest = otpDigest(otp);

  // Store OTP using user_id, not email.
  const stored = await authPool.query(
    `INSERT INTO password_reset_otps
       (
         user_id,
         purpose,
         otp_hash,
         expires_at,
         attempts,
         resend_after,
         reset_token_hash,
         reset_expires_at,
         verified_at,
         created_at
       )
     VALUES (
       $1,
       'password_reset',
       $2,
       NOW() + ($3 * INTERVAL '1 millisecond'),
       0,
       NOW() + ($4 * INTERVAL '1 millisecond'),
       NULL,
       NULL,
       NULL,
       NOW()
     )
     ON CONFLICT (user_id) DO UPDATE
       SET purpose = 'password_reset',
           otp_hash = EXCLUDED.otp_hash,
           expires_at = EXCLUDED.expires_at,
           attempts = 0,
           resend_after = EXCLUDED.resend_after,
           reset_token_hash = NULL,
           reset_expires_at = NULL,
           verified_at = NULL,
           created_at = NOW()
     WHERE password_reset_otps.resend_after IS NULL
        OR password_reset_otps.resend_after <= NOW()
     RETURNING user_id`,
    [
      userId,
      digest,
      OTP_TTL_MS,
      RESEND_COOLDOWN_MS,
    ]
  );

  if (!stored.rowCount) {
    sendJson(res, 200, {
      ok: true,
      message: GENERIC_MESSAGE,
    });
    return;
  }

  try {
    await sendOtpEmail(email, otp);
  } catch (error) {
    // Remove the failed OTP.
    await authPool.query(
      `DELETE FROM password_reset_otps
        WHERE user_id = $1
          AND purpose = 'password_reset'
          AND otp_hash = $2`,
      [userId, digest]
    );

    console.error(
      'Password reset email delivery failed:',
      error.message
    );

    sendJson(res, 503, {
      ok: false,
      error: 'Unable to send the verification email right now. Please try again later.',
    });

    return;
  }

  sendJson(res, 200, {
    ok: true,
    message: GENERIC_MESSAGE,
  });
}

// --------------------------------------------------
// 2. VERIFY RESET OTP
// --------------------------------------------------

async function verifyResetOtp(req, res, readJson, sendJson) {
  if (!allowRequest(req)) {
    sendJson(res, 429, {
      ok: false,
      error: 'Too many requests. Try again later.',
    });
    return;
  }

  if (!isConfigured()) {
    sendJson(res, 503, {
      ok: false,
      error: 'Password reset is temporarily unavailable.',
    });
    return;
  }

  const body = await readJson(req);

  const email = normalizeEmail(body.email);
  const otp = typeof body.otp === 'string'
    ? body.otp.trim()
    : '';

  if (!isValidEmail(email) || !/^\d{6}$/.test(otp)) {
    sendJson(res, 400, {
      ok: false,
      error: 'Invalid or expired verification code.',
    });
    return;
  }

  const account = await authPool.query(
    `SELECT u.id AS user_id
       FROM users u
       JOIN auth_identities i
         ON i.user_id = u.id
        AND i.provider = 'password'
      WHERE LOWER(u.email) = $1
        AND u.account_status = 'active'
      LIMIT 1`,
    [email]
  );

  if (!account.rowCount) {
    sendJson(res, 400, {
      ok: false,
      error: 'Invalid or expired verification code.',
    });
    return;
  }

  const userId = account.rows[0].user_id;

  const client = await authPool.connect();

  let resetToken = null;

  try {
    await client.query('BEGIN');

    const result = await client.query(
      `SELECT
          otp_hash,
          expires_at,
          attempts,
          verified_at
       FROM password_reset_otps
       WHERE user_id = $1
         AND purpose = 'password_reset'
       FOR UPDATE`,
      [userId]
    );

    const record = result.rows[0];

    if (
      !record ||
      !record.otp_hash ||
      record.verified_at ||
      new Date(record.expires_at).getTime() <= Date.now() ||
      record.attempts >= MAX_OTP_ATTEMPTS
    ) {
      await client.query('COMMIT');

      sendJson(res, 400, {
        ok: false,
        error: 'Invalid or expired verification code.',
      });

      return;
    }

    const nextAttempts = record.attempts + 1;

    const matches = safeHexEqual(
      record.otp_hash,
      otpDigest(otp)
    );

    if (!matches) {
      await client.query(
        `UPDATE password_reset_otps
            SET attempts = $2,
                otp_hash = CASE
                  WHEN $2 >= $3 THEN NULL
                  ELSE otp_hash
                END
          WHERE user_id = $1
            AND purpose = 'password_reset'`,
        [
          userId,
          nextAttempts,
          MAX_OTP_ATTEMPTS,
        ]
      );

      await client.query('COMMIT');

      sendJson(res, 400, {
        ok: false,
        error: 'Invalid or expired verification code.',
      });

      return;
    }

    // Generate secure, temporary reset token.
    resetToken = crypto.randomBytes(32).toString('base64url');

    await client.query(
      `UPDATE password_reset_otps
          SET otp_hash = NULL,
              verified_at = NOW(),
              reset_token_hash = $2,
              reset_expires_at =
                NOW() + ($3 * INTERVAL '1 millisecond')
        WHERE user_id = $1
          AND purpose = 'password_reset'`,
      [
        userId,
        hashToken(resetToken),
        RESET_TOKEN_TTL_MS,
      ]
    );

    await client.query('COMMIT');

  } catch (error) {
    await client.query('ROLLBACK');
    throw error;

  } finally {
    client.release();
  }

  sendJson(res, 200, {
    ok: true,
    resetToken,
  });
}

// --------------------------------------------------
// 3. RESET PASSWORD
// --------------------------------------------------

async function resetPassword(req, res, readJson, sendJson) {
  if (!allowRequest(req)) {
    sendJson(res, 429, {
      ok: false,
      error: 'Too many requests. Try again later.',
    });
    return;
  }

  const body = await readJson(req);

  const resetToken =
    typeof body.resetToken === 'string'
      ? body.resetToken
      : '';

  const newPassword =
    typeof body.newPassword === 'string'
      ? body.newPassword
      : '';

  if (!/^[A-Za-z0-9_-]{40,60}$/.test(resetToken)) {
    sendJson(res, 400, {
      ok: false,
      error: 'The password reset session is invalid or expired. Start again.',
    });
    return;
  }

  if (newPassword.length < 8 || newPassword.length > 128) {
    sendJson(res, 400, {
      ok: false,
      error: 'Password must be between 8 and 128 characters.',
    });
    return;
  }

  const passwordHash = await hashPassword(newPassword);

  const client = await authPool.connect();

  try {
    await client.query('BEGIN');

    const reset = await client.query(
      `SELECT user_id
         FROM password_reset_otps
        WHERE reset_token_hash = $1
          AND purpose = 'password_reset'
          AND verified_at IS NOT NULL
          AND reset_expires_at > NOW()
        FOR UPDATE`,
      [hashToken(resetToken)]
    );

    if (!reset.rowCount) {
      await client.query('ROLLBACK');

      sendJson(res, 400, {
        ok: false,
        error: 'The password reset session is invalid or expired. Start again.',
      });

      return;
    }

    const userId = reset.rows[0].user_id;

    const identity = await client.query(
      `SELECT i.id, u.id AS user_id
         FROM auth_identities i
         JOIN users u ON u.id = i.user_id
        WHERE u.id = $1
          AND i.provider = 'password'
          AND u.account_status = 'active'
        FOR UPDATE OF i, u`,
      [userId]
    );

    if (!identity.rowCount) {
      await client.query(
        `DELETE FROM password_reset_otps
          WHERE user_id = $1
            AND purpose = 'password_reset'`,
        [userId]
      );

      await client.query('COMMIT');

      sendJson(res, 400, {
        ok: false,
        error: 'This account cannot reset a password using email/password sign-in.',
      });

      return;
    }

    // Update password hash.
    await client.query(
      `UPDATE auth_identities
          SET password_hash = $2
        WHERE id = $1`,
      [
        identity.rows[0].id,
        passwordHash,
      ]
    );

    // Revoke all existing sessions.
    await client.query(
      `UPDATE user_sessions
          SET revoked_at = NOW()
        WHERE user_id = $1
          AND revoked_at IS NULL`,
      [userId]
    );

    // Delete reset record to prevent token reuse.
    await client.query(
      `DELETE FROM password_reset_otps
        WHERE user_id = $1
          AND purpose = 'password_reset'`,
      [userId]
    );

    await client.query('COMMIT');

    sendJson(res, 200, {
      ok: true,
      message: 'Your password has been changed. Please sign in again.',
    });

  } catch (error) {
    await client.query('ROLLBACK');
    throw error;

  } finally {
    client.release();
  }
}

// --------------------------------------------------
// ROUTE HANDLER
// --------------------------------------------------

export async function handlePasswordResetRequest(
  req,
  res,
  pathname,
  helpers
) {
  const { readJson, sendJson } = helpers;

  if (
    req.method === 'POST' &&
    pathname === '/api/auth/forgot-password'
  ) {
    await forgotPassword(req, res, readJson, sendJson);
    return true;
  }

  if (
    req.method === 'POST' &&
    pathname === '/api/auth/verify-reset-otp'
  ) {
    await verifyResetOtp(req, res, readJson, sendJson);
    return true;
  }

  if (
    req.method === 'POST' &&
    pathname === '/api/auth/reset-password'
  ) {
    await resetPassword(req, res, readJson, sendJson);
    return true;
  }

  return false;
}
