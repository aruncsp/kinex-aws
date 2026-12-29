import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRedisEndpoint } from './redisConfig';

test('parseRedisEndpoint handles missing and placeholder values', () => {
  assert.equal(parseRedisEndpoint(undefined), null);
  assert.equal(parseRedisEndpoint(''), null);
  assert.equal(parseRedisEndpoint('MY_REDIS_URL'), null);
  assert.equal(parseRedisEndpoint('not a valid endpoint'), null);
  assert.equal(parseRedisEndpoint('https://example.com'), null);
});

test('parseRedisEndpoint parses full redis:// and rediss:// URLs', () => {
  const plain = parseRedisEndpoint('redis://cache.example.com:6380');
  assert.ok(plain);
  assert.equal(plain.tls, false);
  assert.equal(plain.isAwsElasticache, false);

  const secure = parseRedisEndpoint('rediss://default:secret@my-cache.use1.cache.amazonaws.com:6379');
  assert.ok(secure);
  assert.equal(secure.tls, true);
  assert.equal(secure.isAwsElasticache, true);
});

test('parseRedisEndpoint normalizes bare AWS ElastiCache endpoints', () => {
  const bare = parseRedisEndpoint('kinex.abc123.ng.0001.use1.cache.amazonaws.com:6379');
  assert.ok(bare);
  assert.equal(bare.url, 'redis://kinex.abc123.ng.0001.use1.cache.amazonaws.com:6379');
  assert.equal(bare.tls, false);
  assert.equal(bare.isAwsElasticache, true);

  const serverless = parseRedisEndpoint('kinex-serverless.abc123.use1.serverless.amazonaws.com');
  assert.ok(serverless);
  assert.equal(serverless.tls, true);
  assert.equal(serverless.isAwsElasticache, true);
  assert.match(serverless.url, /:6379$/);
});
