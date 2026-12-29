/**
 * SINC Platform — Server-Side Authentication & Authorization Helper
 *
 * Provides cryptographic and session-level validation for Next.js API route handlers.
 * Enforces:
 * - Presence of Authorization: Bearer <token> header
 * - Token structural validity
 * - Token expiration
 * - Subject (userId) claim integrity
 * - Cryptographic signature check (when SUPABASE_JWT_SECRET is configured)
 */

import crypto from 'crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { createClient } from '@supabase/supabase-js';
type JWTVerifyGetKey = ReturnType<typeof createRemoteJWKSet>;

export type ServerAuthResult =
  | {
      authenticated: true;
      userId: string;
      role: string;
      token: string;
    }
  | {
      authenticated: false;
      status: number;
      error: string;
    };

export interface VerifyServerAuthOptions {
  jwks?: any;
  jwtSecret?: string;
  supabaseUrl?: string;
  allowedAlgorithms?: string[];
}

/**
 * Supported Supabase JWT Signing Modes:
 * - Asymmetric: ES256 (Staging project standard ECDSA P-256 via public JWKS)
 * - Symmetric: HS256 (Supported when SUPABASE_JWT_SECRET is explicitly configured)
 */
export const SUPPORTED_JWT_SIGNING_ALGORITHMS = ['ES256', 'HS256'] as const;
export const CONFIRMED_JWT_SIGNING_ALGORITHM = 'ES256' as const;

let cachedJWKS: JWTVerifyGetKey | null = null;
let cachedJWKSUrl: string | null = null;

export function getRemoteJWKSet(jwksUrl: string): JWTVerifyGetKey {
  if (cachedJWKS && cachedJWKSUrl === jwksUrl) {
    return cachedJWKS;
  }
  cachedJWKS = createRemoteJWKSet(new URL(jwksUrl), {
    cooldownDuration: 30000,
    cacheMaxAge: 600000 // 10 minutes
  });
  cachedJWKSUrl = jwksUrl;
  return cachedJWKS;
}

export function resetRemoteJWKSetCache(): void {
  cachedJWKS = null;
  cachedJWKSUrl = null;
}

let hasLoggedJwtModeNotice = false;
export function assertJwtConfiguration(): void {
  if (hasLoggedJwtModeNotice) return;
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (!url && !secret) {
    console.warn('[ServerAuth] WARNING: Neither SUPABASE_URL (for JWKS) nor SUPABASE_JWT_SECRET is configured. Verification will fail closed.');
  } else {
    console.log(
      `[ServerAuth] JWT verification configured: ES256 (JWKS via ${url || 'unconfigured'})` +
      (secret ? ' + HS256 (Symmetric HMAC fallback)' : ' (asymmetric only; HS256 disabled)')
    );
  }
  hasLoggedJwtModeNotice = true;
}

export async function verifyServerAuth(req: Request, options?: VerifyServerAuthOptions): Promise<ServerAuthResult> {
  assertJwtConfiguration();

  const authHeader = req.headers.get('authorization');
  if (!authHeader || typeof authHeader !== 'string') {
    return {
      authenticated: false,
      status: 401,
      error: 'Unauthorized: Missing Authorization header'
    };
  }

  if (!authHeader.startsWith('Bearer ') && !authHeader.startsWith('bearer ')) {
    return {
      authenticated: false,
      status: 401,
      error: 'Unauthorized: Bearer token format required'
    };
  }

  const clean = authHeader.replace(/^Bearer\s+/i, '').trim();
  if (!clean) {
    return {
      authenticated: false,
      status: 401,
      error: 'Unauthorized: Empty or invalid Bearer token'
    };
  }

  const parts = clean.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1]) {
    return {
      authenticated: false,
      status: 401,
      error: 'Unauthorized: Malformed JWT token structure'
    };
  }

  // 1. Decode and validate header
  let header: any;
  try {
    const headerStr = Buffer.from(parts[0], 'base64url').toString('utf8');
    header = JSON.parse(headerStr);
  } catch {
    return {
      authenticated: false,
      status: 401,
      error: 'Unauthorized: Failed to parse token header'
    };
  }

  if (!header || typeof header !== 'object') {
    return {
      authenticated: false,
      status: 401,
      error: 'Unauthorized: Invalid token header structure'
    };
  }

  if (!header.alg || header.alg.toLowerCase() === 'none') {
    return {
      authenticated: false,
      status: 401,
      error: 'Unauthorized: Algorithm "none" is not permitted'
    };
  }

  const alg = String(header.alg).toUpperCase();
  if (alg !== 'ES256' && alg !== 'HS256') {
    return {
      authenticated: false,
      status: 401,
      error: `Unauthorized: Unsupported signing algorithm "${header.alg}". Expected ES256 or HS256.`
    };
  }

  if (!parts[2]) {
    return {
      authenticated: false,
      status: 401,
      error: 'Unauthorized: Missing token signature'
    };
  }

  let payload: any;

  // 2. Cryptographic signature check
  if (alg === 'HS256') {
    const jwtSecret = options?.jwtSecret || process.env.SUPABASE_JWT_SECRET;
    if (!jwtSecret || typeof jwtSecret !== 'string' || jwtSecret.trim() === '') {
      return {
        authenticated: false,
        status: 500,
        error: 'Server configuration error: SUPABASE_JWT_SECRET required'
      };
    }

    try {
      const expectedSignature = crypto
        .createHmac('sha256', jwtSecret)
        .update(`${parts[0]}.${parts[1]}`)
        .digest('base64url');

      const expectedBuf = Buffer.from(expectedSignature, 'utf8');
      const actualBuf = Buffer.from(parts[2], 'utf8');

      if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
        return {
          authenticated: false,
          status: 401,
          error: 'Unauthorized: Invalid token signature'
        };
      }

      const jsonStr = Buffer.from(parts[1], 'base64url').toString('utf8');
      payload = JSON.parse(jsonStr);
    } catch {
      return {
        authenticated: false,
        status: 401,
        error: 'Unauthorized: Cryptographic signature verification failed'
      };
    }
  } else if (alg === 'ES256') {
    const supabaseUrl =
      options?.supabaseUrl ||
      process.env.SUPABASE_URL ||
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      process.env.VITE_SUPABASE_URL;

    let keySource: any = options?.jwks;
    if (!keySource) {
      if (!supabaseUrl || typeof supabaseUrl !== 'string' || supabaseUrl.trim() === '') {
        return {
          authenticated: false,
          status: 500,
          error: 'Server configuration error: SUPABASE_URL required for JWKS verification'
        };
      }
      const jwksUrl = `${supabaseUrl.replace(/\/+$/, '')}/auth/v1/.well-known/jwks.json`;
      keySource = getRemoteJWKSet(jwksUrl);
    }

    try {
      const verifyOpts: any = {
        algorithms: ['ES256']
      };
      if (!options?.jwks && supabaseUrl) {
        verifyOpts.issuer = `${supabaseUrl.replace(/\/+$/, '')}/auth/v1`;
      } else if (options?.supabaseUrl) {
        verifyOpts.issuer = `${options.supabaseUrl.replace(/\/+$/, '')}/auth/v1`;
      }

      const verified = await jwtVerify(clean, keySource, verifyOpts);
      payload = verified.payload;
    } catch (err: any) {
      const errMsg = err?.message || 'Verification failed';
      if (errMsg.toLowerCase().includes('expired') || err.code === 'ERR_JWT_EXPIRED') {
        return {
          authenticated: false,
          status: 401,
          error: 'Unauthorized: Session token has expired'
        };
      }
      return {
        authenticated: false,
        status: 401,
        error: `Unauthorized: Invalid token signature (${errMsg})`
      };
    }
  }

  // 3. Validate payload claims
  if (!payload || typeof payload !== 'object') {
    return {
      authenticated: false,
      status: 401,
      error: 'Unauthorized: Invalid token payload structure'
    };
  }

  if (!payload.exp || typeof payload.exp !== 'number') {
    return {
      authenticated: false,
      status: 401,
      error: 'Unauthorized: Token missing exp claim'
    };
  }

  if (payload.exp * 1000 < Date.now()) {
    return {
      authenticated: false,
      status: 401,
      error: 'Unauthorized: Session token has expired'
    };
  }

  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.trim() === '') {
    return {
      authenticated: false,
      status: 401,
      error: 'Unauthorized: Missing subject (sub) claim in token'
    };
  }

  if (payload.aud && payload.aud !== 'authenticated') {
    return {
      authenticated: false,
      status: 401,
      error: 'Unauthorized: Invalid token audience'
    };
  }

  if (payload.role && payload.role !== 'authenticated' && payload.role !== 'service_role') {
    return {
      authenticated: false,
      status: 401,
      error: 'Unauthorized: Invalid token role'
    };
  }

  return {
    authenticated: true,
    userId: String(payload.sub).trim(),
    role: payload.role || 'authenticated',
    token: clean
  };
}

/**
 * Server-only Supabase Admin Client Factory.
 * Strict rules:
 * - Uses ONLY server-only environment variables: SUPABASE_URL and SUPABASE_SECRET_KEY.
 * - NEVER reads or falls back to NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY.
 * - NEVER exposes the secret key in return values, errors, or logs.
 * - Returns null if required server configuration is missing.
 */
let cachedServerAdminClient: any = null;

export function getServerSupabaseAdminClient(): any | null {
  if (cachedServerAdminClient) return cachedServerAdminClient;

  const url = process.env.SUPABASE_URL;
  const secretKey = process.env.SUPABASE_SECRET_KEY;

  if (!url || !secretKey || typeof url !== 'string' || typeof secretKey !== 'string' || url.trim() === '' || secretKey.trim() === '') {
    return null;
  }

  try {
    cachedServerAdminClient = createClient(url.trim(), secretKey.trim(), {
      auth: {
        persistSession: false,
        autoRefreshToken: false
      }
    });
    return cachedServerAdminClient;
  } catch (err: any) {
    console.error('[ServerAuth] Failed to initialize server Supabase admin client:', err?.message || 'Unknown error');
    return null;
  }
}
