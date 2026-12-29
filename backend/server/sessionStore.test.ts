import assert from 'node:assert/strict';
import test from 'node:test';
import { SessionStore } from './sessionStore';

const DEFAULT_PERMS = {
  canAnalyze: true,
  canEditTree: true,
  canDeleteItems: true,
  canExport: true,
  canSubmitToTracker: true,
  canManageConfig: true,
  canManageOrgModels: true,
};

test('stateless signed session token verifies across independent SessionStore instances', async () => {
  const prevSecret = process.env.SESSION_SECRET;
  const prevRedis = process.env.REDIS_URL;
  process.env.SESSION_SECRET = 'test-shared-secret-for-lambda';
  delete process.env.REDIS_URL;

  try {
    const storeA = new SessionStore(3600, 'kinex:sess:');
    const storeB = new SessionStore(3600, 'kinex:sess:');

    const created = await storeA.create('admin', 'enterprise', DEFAULT_PERMS, 'arun@example.com');
    assert.ok(created.token.startsWith('v1.'), 'expected signed v1 token');

    const verifiedOnB = await storeB.get(created.token);
    assert.ok(verifiedOnB, 'second instance must accept token signed with same secret');
    assert.equal(verifiedOnB.user.email, 'arun@example.com');
    assert.equal(verifiedOnB.deploymentMode, 'enterprise');
    assert.equal(verifiedOnB.sessionId, created.sessionId);

    // Tampered token must be rejected
    const tampered = `${created.token.slice(0, -2)}aa`;
    assert.equal(await storeB.get(tampered), null);

    // Revoking on storeB immediately blocks reuse on storeB
    await storeB.delete(created.token);
    assert.equal(await storeB.get(created.token), null);
  } finally {
    if (prevSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSecret;
    if (prevRedis === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = prevRedis;
  }
});

test('expired stateless session token is rejected', async () => {
  const prevSecret = process.env.SESSION_SECRET;
  const prevRedis = process.env.REDIS_URL;
  process.env.SESSION_SECRET = 'test-shared-secret-expiry';
  delete process.env.REDIS_URL;

  try {
    const store = new SessionStore(-1, 'kinex:sess:');
    const created = await store.create('admin', 'personal', DEFAULT_PERMS, 'user@example.com');
    const storeB = new SessionStore(3600, 'kinex:sess:');
    assert.equal(await storeB.get(created.token), null);
  } finally {
    if (prevSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSecret;
    if (prevRedis === undefined) delete process.env.REDIS_URL;
    else process.env.REDIS_URL = prevRedis;
  }
});
