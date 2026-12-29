/**
 * The server's own sign-in check (src/lib/serverAuth.ts), used by every /api/admin route:
 * missing configuration, missing or malformed header, malformed, expired, unsigned, wrongly signed
 * and forged tokens are refused; ES256 tokens are verified against the project's public keys.
 * Runs in memory only: test tokens, no remote calls.
 */

const crypto = require('crypto');
const { generateKeyPair, SignJWT, exportJWK, createLocalJWKSet } = require('jose');

const TEST_SECRET = 'sinc_auth_test_secret_1234567890_abcdef_isolated';
process.env.SUPABASE_JWT_SECRET = TEST_SECRET;
process.env.NODE_ENV = 'test';

function createTestToken(sub, expiresInSec = 3600, options = {}) {
  const header = {
    alg: options.alg || 'HS256',
    typ: 'JWT'
  };
  const payload = {
    sub,
    aud: options.aud !== undefined ? options.aud : 'authenticated',
    role: options.role !== undefined ? options.role : 'authenticated',
    exp: Math.floor(Date.now() / 1000) + expiresInSec
  };
  const hB64 = Buffer.from(JSON.stringify(header)).toString('base64url');
  const pB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');

  if (options.alg === 'none') {
    return `${hB64}.${pB64}.`;
  }

  const secretToUse = options.secret || TEST_SECRET;
  const sig = crypto.createHmac('sha256', secretToUse).update(`${hB64}.${pB64}`).digest('base64url');
  return `${hB64}.${pB64}.${sig}`;
}

const { verifyServerAuth } = require('../../src/lib/serverAuth.ts');

async function runServerAuthTests() {
  console.log('================================================================');
  console.log('SINC — SERVER SIGN-IN CHECK');
  console.log('================================================================\n');

  let passed = 0;
  let total = 0;

  function recordPass(name) {
    passed++;
    total++;
    console.log(`[PASS] Test ${total}: ${name}`);
  }

  function recordFail(name, err) {
    total++;
    console.error(`[FAIL] Test ${total}: ${name} —`, err);
  }

  // -------------------------------------------------------------
  // Setup Local EC Key Pair & Local JWKS for Asymmetric Tests
  // -------------------------------------------------------------
  const { publicKey: testEcPublic, privateKey: testEcPrivate } = await generateKeyPair('ES256');
  const testEcJwk = await exportJWK(testEcPublic);
  testEcJwk.kid = 'test-es256-kid';
  const localJwks = createLocalJWKSet({ keys: [testEcJwk] });

  // -------------------------------------------------------------
  // TEST 1: Missing Server Configuration (Fail-Closed)
  // -------------------------------------------------------------
  {
    const originalSecret = process.env.SUPABASE_JWT_SECRET;
    delete process.env.SUPABASE_JWT_SECRET;
    const req = new Request('http://localhost:3000/api/admin/dashboard', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${createTestToken('user-alice-123')}`
      },
      body: JSON.stringify({ recipientId: 'user-bob-999', message: 'Hello' })
    });
    const auth = await verifyServerAuth(req);
    process.env.SUPABASE_JWT_SECRET = originalSecret;

    if (!auth.authenticated && auth.status === 500 && auth.error.includes('SUPABASE_JWT_SECRET required')) {
      recordPass('Missing SUPABASE_JWT_SECRET fails closed with 500 Server Configuration Error');
    } else {
      recordFail('Missing verification configuration', `Expected status 500 fail-closed, got: ${JSON.stringify(auth)}`);
    }
  }

  // -------------------------------------------------------------
  // TEST 2: Missing Authorization Header
  // -------------------------------------------------------------
  {
    const req = new Request('http://localhost:3000/api/admin/dashboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: 'alice', subscription: { endpoint: 'https://push.example.com/123' } })
    });
    const auth = await verifyServerAuth(req);
    if (!auth.authenticated && auth.status === 401 && auth.error.includes('Missing Authorization header')) {
      recordPass('Missing Authorization header returns 401 Unauthorized');
    } else {
      recordFail('Missing Authorization header', `Expected 401, got: ${JSON.stringify(auth)}`);
    }
  }

  // -------------------------------------------------------------
  // TEST 3: Malformed Authorization Header (Not Bearer)
  // -------------------------------------------------------------
  {
    const req = new Request('http://localhost:3000/api/admin/dashboard', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Basic dXNlcjpwYXNz'
      },
      body: JSON.stringify({ recipientId: 'user-bob-999', message: 'Hello' })
    });
    const auth = await verifyServerAuth(req);
    if (!auth.authenticated && auth.status === 401 && auth.error.includes('Bearer token format required')) {
      recordPass('Non-Bearer Authorization header returns 401 Unauthorized');
    } else {
      recordFail('Non-Bearer header', `Expected 401, got: ${JSON.stringify(auth)}`);
    }
  }

  // -------------------------------------------------------------
  // TEST 4: Malformed JWT Token Structure
  // -------------------------------------------------------------
  {
    const req = new Request('http://localhost:3000/api/admin/dashboard', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer invalid.token.with.too.many.segments.123'
      },
      body: JSON.stringify({ recipientId: 'user-bob-999', message: 'Hello' })
    });
    const auth = await verifyServerAuth(req);
    if (!auth.authenticated && auth.status === 401 && auth.error.includes('Malformed JWT token structure')) {
      recordPass('Malformed JWT structure returns 401 Unauthorized');
    } else {
      recordFail('Malformed JWT', `Expected 401, got: ${JSON.stringify(auth)}`);
    }
  }

  // -------------------------------------------------------------
  // TEST 5: Expired Session Token
  // -------------------------------------------------------------
  {
    const expiredToken = createTestToken('user-alice-123', -60);
    const req = new Request('http://localhost:3000/api/admin/dashboard', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${expiredToken}`
      },
      body: JSON.stringify({ recipientId: 'user-bob-999', message: 'Hello' })
    });
    const auth = await verifyServerAuth(req);
    if (!auth.authenticated && auth.status === 401 && auth.error.includes('expired')) {
      recordPass('Expired session token returns 401 Unauthorized');
    } else {
      recordFail('Expired token', `Expected 401 expired error, got: ${JSON.stringify(auth)}`);
    }
  }

  // -------------------------------------------------------------
  // TEST 6: Unsupported Signing Algorithm (alg: none)
  // -------------------------------------------------------------
  {
    const noneToken = createTestToken('user-attacker-none', 3600, { alg: 'none' });
    const req = new Request('http://localhost:3000/api/admin/dashboard', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${noneToken}`
      },
      body: JSON.stringify({ recipientId: 'user-bob-999', message: 'Hello' })
    });
    const auth = await verifyServerAuth(req);
    if (!auth.authenticated && auth.status === 401 && (auth.error.includes('Unsupported signing algorithm') || auth.error.includes('Algorithm "none" is not permitted'))) {
      recordPass('Unsupported signing algorithm (alg: none) returns 401 Unauthorized');
    } else {
      recordFail('alg: none token', `Expected 401 unsupported alg, got: ${JSON.stringify(auth)}`);
    }
  }

  // -------------------------------------------------------------
  // TEST 7: Unsupported Signing Algorithm (alg: RS256)
  // -------------------------------------------------------------
  {
    const rsToken = createTestToken('user-attacker-rs', 3600, { alg: 'RS256' });
    const req = new Request('http://localhost:3000/api/admin/dashboard', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${rsToken}`
      },
      body: JSON.stringify({ recipientId: 'user-bob-999', message: 'Hello' })
    });
    const auth = await verifyServerAuth(req);
    if (!auth.authenticated && auth.status === 401 && auth.error.includes('Unsupported signing algorithm')) {
      recordPass('Unsupported signing algorithm (alg: RS256) returns 401 Unauthorized');
    } else {
      recordFail('alg: RS256 token', `Expected 401 unsupported alg, got: ${JSON.stringify(auth)}`);
    }
  }

  // -------------------------------------------------------------
  // TEST 8: Invalid / Forged Cryptographic Signature
  // -------------------------------------------------------------
  {
    const forgedToken = createTestToken('user-forger-666', 3600, { secret: 'different_wrong_secret_123' });
    const req = new Request('http://localhost:3000/api/admin/dashboard', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${forgedToken}`
      },
      body: JSON.stringify({ recipientId: 'user-bob-999', message: 'Hello' })
    });
    const auth = await verifyServerAuth(req);
    if (!auth.authenticated && auth.status === 401 && auth.error.includes('Invalid token signature')) {
      recordPass('Invalid cryptographic signature returns 401 Unauthorized');
    } else {
      recordFail('Forged signature', `Expected 401 invalid signature, got: ${JSON.stringify(auth)}`);
    }
  }

  // -------------------------------------------------------------
  // TEST 8B: Asymmetric Token (ES256 via JWKS) Verification
  // -------------------------------------------------------------
  {
    const esToken = await new SignJWT({ sub: 'user-alice-123', aud: 'authenticated', role: 'authenticated' })
      .setProtectedHeader({ alg: 'ES256', kid: 'test-es256-kid' })
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(testEcPrivate);
    const req = new Request('http://localhost:3000/api/admin/dashboard', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${esToken}`
      },
      body: JSON.stringify({ recipientId: 'user-bob-999', message: 'Hello' })
    });
    const auth = await verifyServerAuth(req, { jwks: localJwks });
    if (auth.authenticated && auth.userId === 'user-alice-123') {
      recordPass('Valid asymmetric token (ES256 via JWKS) authenticates successfully');
    } else {
      recordFail('Asymmetric token authentication', `Expected authenticated true, got: ${JSON.stringify(auth)}`);
    }
  }

  // -------------------------------------------------------------
  // TEST 8C: Asymmetric Expired Token (ES256) Rejection
  // -------------------------------------------------------------
  {
    const esExpired = await new SignJWT({ sub: 'user-alice-123', aud: 'authenticated', role: 'authenticated' })
      .setProtectedHeader({ alg: 'ES256', kid: 'test-es256-kid' })
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(testEcPrivate);
    const req = new Request('http://localhost:3000/api/admin/dashboard', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${esExpired}`
      },
      body: JSON.stringify({ recipientId: 'user-bob-999', message: 'Hello' })
    });
    const auth = await verifyServerAuth(req, { jwks: localJwks });
    if (!auth.authenticated && auth.status === 401 && auth.error.includes('expired')) {
      recordPass('Expired asymmetric token (ES256) returns 401 Unauthorized');
    } else {
      recordFail('Expired asymmetric token', `Expected 401 expired error, got: ${JSON.stringify(auth)}`);
    }
  }

  console.log(`\n================================================================`);
  console.log(`SERVER SIGN-IN RESULTS: ${passed} / ${total} PASSED`);
  console.log(`================================================================\n`);

  if (passed !== total) {
    process.exit(1);
  }
}

runServerAuthTests().catch((err) => {
  console.error('Test execution failed:', err);
  process.exit(1);
});
