import crypto from 'node:crypto';
import Redis from 'ioredis';
import type { DeploymentMode, RolePermissions, SessionInfo, UserRole } from '../../shared/types';
import { logEvent } from './logger';
import { parseRedisEndpoint, type ParsedRedisConfig } from './redisConfig';
import { deriveDisplayNameFromEmail } from '../../shared/validation';

interface StoredSession {
  info: SessionInfo;
  expiresAtMs: number;
}

const DEFAULT_AVATAR_URL = '/src/assets/images/avatar_product_lead_1798180911762.jpg';

const PERSONA_BY_ROLE: Record<
  UserRole,
  { id: string; name: string; email: string; organization: string }
> = {
  admin: {
    id: 'usr-admin-01',
    name: 'Elena Vance',
    email: 'elena.vance@northstar.example',
    organization: 'Northstar Systems',
  },
  manager: {
    id: 'usr-mgr-02',
    name: 'Marcus Chen',
    email: 'marcus.chen@northstar.example',
    organization: 'Northstar Systems',
  },
  user: {
    id: 'usr-dev-03',
    name: 'Priya Nair',
    email: 'priya.nair@northstar.example',
    organization: 'Northstar Systems',
  },
};

export interface RedisSessionStatus {
  configured: boolean;
  connected: boolean;
  isAwsElasticache: boolean;
  tlsEnabled: boolean;
  activeBackend: 'redis' | 'memory-ttl';
  lastErrorKind?: string;
}

function classifyError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/ETIMEDOUT|timeout/i.test(msg)) return 'timeout';
  if (/ENOTFOUND|EAI_AGAIN/i.test(msg)) return 'dns';
  if (/ECONNREFUSED/i.test(msg)) return 'refused';
  if (/WRONGPASS|NOAUTH|AUTH/i.test(msg)) return 'auth';
  if (/TLS|SSL|CERT/i.test(msg)) return 'tls';
  return 'connection_error';
}

const TOKEN_VERSION = 'v1';

function deriveSigningSecret(): Buffer {
  const explicit = process.env.SESSION_SECRET?.trim();
  if (explicit) {
    return crypto.createHash('sha256').update(`kinex-sess-v1:${explicit}`).digest();
  }
  const providerKey = process.env.GEMINI_API_KEY?.trim();
  if (providerKey) {
    return crypto.createHash('sha256').update(`kinex-sess-v1:${providerKey}`).digest();
  }
  return crypto.randomBytes(32);
}

/**
 * Live Redis session store backed by ioredis (supports AWS ElastiCache Redis
 * with TLS/serverless detection) plus an automatic HMAC-signed stateless token
 * fallback when REDIS_URL is unset or unreachable, ensuring sessions remain
 * valid across concurrent serverless/Lambda instances.
 * Never logs or exposes raw endpoints or credentials.
 */
export class SessionStore {
  private memorySessions = new Map<string, StoredSession>();
  private revokedTokens = new Map<string, number>();
  private readonly ttlSeconds: number;
  private readonly keyPrefix: string;
  private readonly parsedConfig: ParsedRedisConfig | null;
  private readonly signingSecret: Buffer;
  private redisClient: Redis | null = null;
  private redisConnected = false;
  private lastErrorKind?: string;

  constructor(ttlSeconds = 3600, keyPrefix = 'kinex:sess:') {
    this.ttlSeconds = ttlSeconds;
    this.keyPrefix = keyPrefix;
    this.parsedConfig = parseRedisEndpoint(process.env.REDIS_URL);
    this.signingSecret = deriveSigningSecret();

    if (this.parsedConfig) {
      this.initRedis(this.parsedConfig);
    }
  }

  private initRedis(cfg: ParsedRedisConfig): void {
    try {
      const client = new Redis(cfg.url, {
        lazyConnect: true,
        connectTimeout: 4000,
        commandTimeout: 3000,
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        retryStrategy: () => {
          // Stop automatic reconnect loops in environments without VPC access
          // so unreachable private ElastiCache endpoints do not spam logs.
          return null;
        },
        ...(cfg.tls ? { tls: {} } : {}),
      });

      client.on('ready', () => {
        this.redisConnected = true;
        this.lastErrorKind = undefined;
        logEvent('INFO', 'redis.connected', {
          awsElasticache: cfg.isAwsElasticache,
          tls: cfg.tls,
        });
      });

      client.on('close', () => {
        this.redisConnected = false;
      });

      client.on('end', () => {
        this.redisConnected = false;
      });

      client.on('error', (err) => {
        const kind = classifyError(err);
        this.redisConnected = false;
        if (kind !== 'connection_error' || !this.lastErrorKind) {
          this.lastErrorKind = kind;
        }
      });

      this.redisClient = client;
    } catch (err) {
      this.lastErrorKind = classifyError(err);
      this.redisClient = null;
      logEvent('INFO', 'redis.fallback.active', {
        reason: this.lastErrorKind,
        awsElasticache: cfg.isAwsElasticache,
        tls: cfg.tls,
        fallback: 'memory-ttl',
      });
    }
  }

  async probeConnection(): Promise<RedisSessionStatus> {
    if (!this.redisClient) {
      return this.getStatus();
    }
    try {
      if (this.redisClient.status === 'wait') {
        await this.redisClient.connect();
      }
      const pong = await this.redisClient.ping();
      this.redisConnected = pong === 'PONG';
      if (this.redisConnected) {
        this.lastErrorKind = undefined;
      }
    } catch (err) {
      const kind = classifyError(err);
      this.redisConnected = false;
      if (kind !== 'connection_error' || !this.lastErrorKind) {
        this.lastErrorKind = kind;
      }
      // Disconnect cleanly so ioredis holds no lingering socket timers
      this.redisClient.disconnect(false);
      logEvent('INFO', 'redis.fallback.active', {
        reason: this.lastErrorKind ?? kind,
        awsElasticache: this.parsedConfig?.isAwsElasticache ?? false,
        tls: this.parsedConfig?.tls ?? false,
        fallback: 'memory-ttl',
      });
    }
    return this.getStatus();
  }

  getBackend(): 'redis' | 'memory-ttl' {
    return this.redisConnected ? 'redis' : 'memory-ttl';
  }

  getStatus(): RedisSessionStatus {
    return {
      configured: Boolean(this.parsedConfig),
      connected: this.redisConnected,
      isAwsElasticache: this.parsedConfig?.isAwsElasticache ?? false,
      tlsEnabled: this.parsedConfig?.tls ?? false,
      activeBackend: this.getBackend(),
      ...(this.lastErrorKind ? { lastErrorKind: this.lastErrorKind } : {}),
    };
  }

  private redisKey(token: string): string {
    return `${this.keyPrefix}${token}`;
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [key, entry] of this.memorySessions.entries()) {
      if (entry.expiresAtMs <= now) {
        this.memorySessions.delete(key);
      }
    }
    for (const [tok, exp] of this.revokedTokens.entries()) {
      if (exp <= now) {
        this.revokedTokens.delete(tok);
      }
    }
  }

  private signStatelessToken(info: Omit<SessionInfo, 'token'>, expiresAtMs: number): string {
    const payload = Buffer.from(JSON.stringify({ ...info, exp: expiresAtMs }), 'utf-8').toString(
      'base64url',
    );
    const sig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(`${TOKEN_VERSION}.${payload}`)
      .digest('base64url');
    return `${TOKEN_VERSION}.${payload}.${sig}`;
  }

  private verifyStatelessToken(token: string): SessionInfo | null {
    const parts = token.split('.');
    if (parts.length !== 3 || parts[0] !== TOKEN_VERSION) return null;
    const [, payload, sig] = parts;
    if (!payload || !sig) return null;

    const expected = crypto
      .createHmac('sha256', this.signingSecret)
      .update(`${TOKEN_VERSION}.${payload}`)
      .digest();
    let provided: Buffer;
    try {
      provided = Buffer.from(sig, 'base64url');
    } catch {
      return null;
    }
    if (provided.length !== expected.length || !crypto.timingSafeEqual(provided, expected)) {
      return null;
    }

    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8')) as SessionInfo & {
        exp?: number;
      };
      if (!parsed || typeof parsed.exp !== 'number' || parsed.exp <= Date.now()) {
        return null;
      }
      if (!parsed.user || !parsed.sessionId || !parsed.permissions) {
        return null;
      }
      const { exp: _exp, ...rest } = parsed;
      return { ...rest, token };
    } catch {
      return null;
    }
  }

  async create(
    role: UserRole,
    deploymentMode: DeploymentMode,
    permissions: RolePermissions,
    email?: string,
  ): Promise<SessionInfo> {
    this.pruneExpired();
    const sessionId = `${this.keyPrefix}${crypto.randomBytes(8).toString('hex')}`;
    const persona = PERSONA_BY_ROLE[role];
    const normalizedEmail = email?.trim().toLowerCase();
    const userId = normalizedEmail
      ? `usr-${crypto.createHash('sha256').update(normalizedEmail).digest('hex').slice(0, 12)}`
      : persona.id;
    const userName = normalizedEmail ? deriveDisplayNameFromEmail(normalizedEmail) : persona.name;
    const userEmail = normalizedEmail ?? persona.email;
    const expiresAtMs = Date.now() + this.ttlSeconds * 1000;
    const activeBackend = this.getBackend();

    const baseInfo: Omit<SessionInfo, 'token'> = {
      sessionId,
      storeBackend: activeBackend,
      user: {
        id: userId,
        name: userName,
        email: userEmail,
        role,
        authMethod: deploymentMode === 'enterprise' ? 'sso_oidc' : 'oauth2',
        organization: deploymentMode === 'enterprise' ? persona.organization : 'Personal Workspace',
        ...(normalizedEmail ? {} : { avatarUrl: DEFAULT_AVATAR_URL }),
      },
      deploymentMode,
      permissions,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };

    let info: SessionInfo = {
      ...baseInfo,
      token: crypto.randomBytes(24).toString('base64url'),
    };

    if (this.redisClient && this.redisConnected) {
      try {
        await this.redisClient.set(
          this.redisKey(info.token),
          JSON.stringify(info),
          'EX',
          this.ttlSeconds,
        );
      } catch (err) {
        this.redisConnected = false;
        this.lastErrorKind = classifyError(err);
        info.storeBackend = 'memory-ttl';
      }
    }

    // Issue HMAC-signed stateless token when Redis is unavailable so concurrent
    // serverless/Lambda instances can validate the session without shared RAM.
    if (info.storeBackend === 'memory-ttl') {
      const signedBase: Omit<SessionInfo, 'token'> = {
        ...baseInfo,
        storeBackend: 'memory-ttl',
      };
      const signedToken = this.signStatelessToken(signedBase, expiresAtMs);
      info = { ...signedBase, token: signedToken };
      this.memorySessions.set(signedToken, { info, expiresAtMs });
    }

    logEvent('INFO', 'session.created', {
      sessionId,
      role,
      deploymentMode,
      backend: info.storeBackend,
    });
    return info;
  }

  async get(token: string | undefined): Promise<SessionInfo | null> {
    if (!token) return null;
    this.pruneExpired();

    if (this.revokedTokens.has(token)) {
      return null;
    }

    if (this.redisClient && this.redisConnected) {
      try {
        const raw = await this.redisClient.get(this.redisKey(token));
        if (raw) {
          return JSON.parse(raw) as SessionInfo;
        }
      } catch (err) {
        this.redisConnected = false;
        this.lastErrorKind = classifyError(err);
      }
    }

    const entry = this.memorySessions.get(token);
    if (entry) return entry.info;

    // Cross-instance verification for signed stateless tokens
    return this.verifyStatelessToken(token);
  }

  async updateSession(
    token: string,
    role: UserRole,
    deploymentMode: DeploymentMode,
    permissions: RolePermissions,
  ): Promise<SessionInfo | null> {
    const existing = await this.get(token);
    if (!existing) return null;

    const persona = PERSONA_BY_ROLE[role];
    const expiresAtMs = Date.now() + this.ttlSeconds * 1000;
    const updated: SessionInfo = {
      ...existing,
      storeBackend: this.getBackend(),
      user: {
        ...existing.user,
        role,
        authMethod: deploymentMode === 'enterprise' ? 'sso_oidc' : 'oauth2',
        organization: deploymentMode === 'enterprise' ? persona.organization : 'Personal Workspace',
      },
      deploymentMode,
      permissions,
      expiresAt: new Date(expiresAtMs).toISOString(),
    };

    if (this.redisClient && this.redisConnected) {
      try {
        await this.redisClient.set(
          this.redisKey(token),
          JSON.stringify(updated),
          'EX',
          this.ttlSeconds,
        );
      } catch (err) {
        this.redisConnected = false;
        this.lastErrorKind = classifyError(err);
        updated.storeBackend = 'memory-ttl';
      }
    }

    if (updated.storeBackend === 'memory-ttl') {
      this.memorySessions.set(token, { info: updated, expiresAtMs });
    }

    logEvent('INFO', 'session.updated', {
      sessionId: updated.sessionId,
      role,
      deploymentMode,
      backend: updated.storeBackend,
    });
    return updated;
  }

  async delete(token: string): Promise<void> {
    if (this.redisClient && this.redisConnected) {
      try {
        await this.redisClient.del(this.redisKey(token));
      } catch (err) {
        this.redisConnected = false;
        this.lastErrorKind = classifyError(err);
      }
    }
    const existing = this.memorySessions.get(token);
    if (existing) {
      this.memorySessions.delete(token);
      this.revokedTokens.set(token, existing.expiresAtMs);
      logEvent('INFO', 'session.deleted', { sessionId: existing.info.sessionId });
    } else if (token.startsWith(`${TOKEN_VERSION}.`)) {
      this.revokedTokens.set(token, Date.now() + this.ttlSeconds * 1000);
      logEvent('INFO', 'session.deleted', { sessionId: 'stateless' });
    }
  }
}
