import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const envPath = path.join(rootDir, '.env');

// Small .env loader retained for compatibility with the existing project.
if (fs.existsSync(envPath)) {
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const index = trimmed.indexOf('=');
    const key = trimmed.slice(0, index).trim();
    const value = trimmed.slice(index + 1).trim().replace(/^['"]|['"]$/g, '');
    if (key && process.env[key] === undefined) process.env[key] = value;
  }
}

const caPath = path.join(__dirname, 'certs', 'prod-ca-2021.crt');
if (!fs.existsSync(caPath)) {
  throw new Error(`PostgreSQL TLS CA certificate not found: ${caPath}`);
}

const pgBase = {
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT || 5432),
  database: process.env.PGDATABASE || 'postgres',
  max: 4,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
  ssl: {
    ca: fs.readFileSync(caPath, 'utf8'),
    rejectUnauthorized: true,
  },
};

function requiredPoolConfig(userKey, passwordKey, max) {
  const user = process.env[userKey];
  const password = process.env[passwordKey];
  if (!pgBase.host) throw new Error('PGHOST must be configured.');
  if (!user || !password) {
    throw new Error(`${userKey} and ${passwordKey} must be configured; refusing to use a shared or administrative database role.`);
  }
  return { ...pgBase, user, password, max };
}

export const config = {
  port: Number(process.env.PORT || process.env.API_PORT || 5001),
  // Public workflow role: course reads and public submissions only.
  pg: requiredPoolConfig('APP_PGUSER', 'APP_PGPASSWORD', Number(process.env.APP_PGPOOL_MAX || 3)),
  // Authentication role: users, identities, profiles, sessions and OAuth states.
  authPg: requiredPoolConfig('AUTH_PGUSER', 'AUTH_PGPASSWORD', Number(process.env.AUTH_PGPOOL_MAX || 3)),
  // Admin role: student records, documents, enquiries and user administration.
  adminPg: requiredPoolConfig('ADMIN_PGUSER', 'ADMIN_PGPASSWORD', Number(process.env.ADMIN_PGPOOL_MAX || 2)),
  // Used only by standalone migration/sync scripts; never opened by the web server.
  migrationPg: { ...pgBase, user: process.env.MIGRATION_PGUSER || '', password: process.env.MIGRATION_PGPASSWORD || '', max: 1 },
  isProduction: process.env.NODE_ENV === 'production',
  frontendUrl: (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, ''),
  appOrigin: (process.env.APP_ORIGIN || process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, ''),
  passwordReset: {
    // Keep this value private and stable; use a random value of at least 32 characters.
    secret: process.env.PASSWORD_RESET_SECRET || '',
    resendApiKey: process.env.RESEND_API_KEY || '',
    fromEmail: process.env.RESEND_FROM_EMAIL || '',
  },
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    redirectUri: process.env.GOOGLE_REDIRECT_URI || `http://localhost:${Number(process.env.API_PORT || 5001)}/api/auth/google/callback`,
  },
};
