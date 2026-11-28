import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import dotenv from 'dotenv';
import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const currentDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(currentDirectory, '..');

// Load the project's root .env file explicitly.
dotenv.config({
  path: path.join(projectRoot, '.env'),
});

// Resolve the service-account path relative to the project root.
const credentialPath = process.env.GOOGLE_APPLICATION_CREDENTIALS
  ? path.resolve(projectRoot, process.env.GOOGLE_APPLICATION_CREDENTIALS)
  : null;

// Try to load the service account. A missing or invalid file does not crash
// the server; it falls back to token-only verification (see below).
let serviceAccount = null;

if (credentialPath && fs.existsSync(credentialPath)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(credentialPath, 'utf8'));

    if (parsed?.type === 'service_account' && parsed.private_key && parsed.client_email) {
      serviceAccount = parsed;
    } else {
      console.warn(
        '[firebaseAdmin] Service-account file is JSON but is missing required fields.'
      );
    }
  } catch {
    console.warn(
      '[firebaseAdmin] Service-account file is not valid JSON. Check the isats-firebase credential.'
    );
  }
} else {
  console.warn('[firebaseAdmin] Service-account file was not found.');
}

const projectId =
  process.env.FIREBASE_PROJECT_ID ||
  serviceAccount?.project_id;

if (!projectId) {
  throw new Error(
    'Firebase project ID is missing. Set FIREBASE_PROJECT_ID in the root .env or provide a valid service-account JSON file.'
  );
}

if (serviceAccount && serviceAccount.project_id !== projectId) {
  throw new Error(
    'FIREBASE_PROJECT_ID does not match the service-account project_id.'
  );
}

// Full mode needs a valid key; reduced mode only needs the project ID.
const hasServiceAccount = Boolean(serviceAccount);

if (!hasServiceAccount) {
  console.warn(
    '[firebaseAdmin] Running WITHOUT a service account. Token signature, expiry and audience are verified, but revoked sessions and disabled accounts are NOT checked.'
  );
}

if (!getApps().length) {
  initializeApp(
    hasServiceAccount
      ? { credential: cert(serviceAccount), projectId }
      : { projectId }
  );
}

export async function verifyFirebaseGoogleToken(idToken) {
  if (
    typeof idToken !== 'string' ||
    idToken.length === 0 ||
    idToken.length > 10000
  ) {
    throw new Error('Invalid Firebase ID token.');
  }

  const firebaseAuth = getAuth();

  // Verify token signature, expiry and project audience.
  // The revocation check (second argument) needs service-account credentials.
  const decoded = await firebaseAuth.verifyIdToken(idToken, hasServiceAccount);

  if (
    decoded.firebase?.sign_in_provider !== 'google.com' ||
    decoded.email_verified !== true ||
    !decoded.email
  ) {
    throw new Error('A verified Google account is required.');
  }

  // Full mode: look the user up and cross-check the Google identity.
  if (hasServiceAccount) {
    const firebaseUser = await firebaseAuth.getUser(decoded.uid);

    if (firebaseUser.disabled) {
      throw new Error('This Firebase account is disabled.');
    }

    const googleIdentity = firebaseUser.providerData.find(
      (provider) => provider.providerId === 'google.com'
    );

    if (
      !googleIdentity?.uid ||
      !googleIdentity.email ||
      googleIdentity.email.toLowerCase() !==
        decoded.email.toLowerCase()
    ) {
      throw new Error('Google account identity could not be verified.');
    }

    return {
      sub: googleIdentity.uid,
      email: decoded.email,
      name: firebaseUser.displayName || decoded.name || '',
    };
  }

  // Reduced mode: use the identity claims inside the verified token.
  const googleUid = decoded.firebase?.identities?.['google.com']?.[0];

  if (!googleUid) {
    throw new Error('Google account identity could not be verified.');
  }

  return {
    sub: googleUid,
    email: decoded.email,
    name: decoded.name || '',
  };
}
