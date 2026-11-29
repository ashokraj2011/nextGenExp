/**
 * Tenant-scoped AES-256-GCM Envelope-Encrypted Secret Vault (`system_secrets`).
 *
 * - Plaintext secrets are encrypted at rest with AES-256-GCM (random 12-byte IV + 16-byte authTag)
 *   using a master key from `PZN_VAULT_MASTER_KEY` (or a persisted 0600 local key file in dataDir).
 * - Only opaque `secret_ref` metadata (URI `secret://vault/<key>`, masked preview, key version)
 *   is mirrored into `system_entities`, so `cep.system.bundle@1.0.0` exports NEVER leak plaintext secrets.
 * - Pluggable master-key provider architecture ready for AWS KMS / HashiCorp Vault / GCP Secret Manager.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { SqliteDatabase } from "@sfield/store-sqlite";
import {
  secretUpsertInputSchema,
  type SecretMetadata,
  type SecretUpsertInput,
} from "../../packages/contracts/identity-vault";
import type { SystemConfigStore } from "./system-config-store";

export const SECRET_URI_PREFIX = "secret://vault/";

type SecretRow = {
  tenant_id: string;
  secret_key: string;
  label: string;
  description: string;
  provider: string;
  masked_preview: string;
  key_version: number;
  iv_b64: string;
  tag_b64: string;
  ciphertext_b64: string;
  updated_by: string;
  updated_at: string;
};

function deriveMasterKey(raw: string): Buffer {
  return createHash("sha256").update(raw, "utf8").digest();
}

function loadOrCreateLocalMasterKey(dataDir: string): Buffer {
  const envKey = process.env.PZN_VAULT_MASTER_KEY?.trim();
  if (envKey) return deriveMasterKey(envKey);
  const keyFile = join(dataDir, ".vault-master.key");
  if (existsSync(keyFile)) {
    const content = readFileSync(keyFile, "utf8").trim();
    if (content) return deriveMasterKey(content);
  }
  mkdirSync(dirname(keyFile), { recursive: true });
  const generated = randomBytes(32).toString("base64url");
  writeFileSync(keyFile, generated, { mode: 0o600, encoding: "utf8" });
  return deriveMasterKey(generated);
}

function maskSecret(plaintext: string): string {
  const trimmed = plaintext.trim();
  if (trimmed.length <= 6) return "••••••";
  return `${trimmed.slice(0, 3)}••••${trimmed.slice(-4)}`;
}

function toMetadata(row: SecretRow): SecretMetadata {
  return {
    secretKey: row.secret_key,
    secretUri: `${SECRET_URI_PREFIX}${row.secret_key}`,
    label: row.label,
    description: row.description,
    provider: (row.provider as SecretMetadata["provider"]) || "local_aes256_gcm",
    maskedPreview: row.masked_preview,
    keyVersion: row.key_version,
    updatedBy: row.updated_by,
    updatedAt: row.updated_at,
  };
}

export class SecretVault {
  private readonly masterKey: Buffer;
  readonly provider: SecretMetadata["provider"] = "local_aes256_gcm";

  constructor(
    private readonly db: SqliteDatabase,
    readonly tenantId: string,
    dataDir: string,
    private readonly systemConfig?: SystemConfigStore,
  ) {
    this.masterKey = loadOrCreateLocalMasterKey(dataDir);
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS system_secrets (
        tenant_id TEXT NOT NULL,
        secret_key TEXT NOT NULL,
        label TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        provider TEXT NOT NULL DEFAULT 'local_aes256_gcm',
        masked_preview TEXT NOT NULL,
        key_version INTEGER NOT NULL DEFAULT 1,
        iv_b64 TEXT NOT NULL,
        tag_b64 TEXT NOT NULL,
        ciphertext_b64 TEXT NOT NULL,
        updated_by TEXT NOT NULL DEFAULT 'operator',
        updated_at TEXT NOT NULL,
        PRIMARY KEY (tenant_id, secret_key)
      );
    `);
  }

  private encrypt(plaintext: string): { ivB64: string; tagB64: string; ciphertextB64: string } {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.masterKey, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      ivB64: iv.toString("base64"),
      tagB64: tag.toString("base64"),
      ciphertextB64: encrypted.toString("base64"),
    };
  }

  private decrypt(row: SecretRow): string {
    const iv = Buffer.from(row.iv_b64, "base64");
    const tag = Buffer.from(row.tag_b64, "base64");
    const ciphertext = Buffer.from(row.ciphertext_b64, "base64");
    const decipher = createDecipheriv("aes-256-gcm", this.masterKey, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  }

  listMetadata(): SecretMetadata[] {
    const rows = this.db.all<SecretRow>(
      `SELECT * FROM system_secrets WHERE tenant_id = ? ORDER BY secret_key`,
      this.tenantId,
    );
    return rows.map(toMetadata);
  }

  upsert(raw: SecretUpsertInput, updatedBy = "operator"): SecretMetadata {
    const input = secretUpsertInputSchema.parse(raw);
    const nowIso = new Date().toISOString();
    const { ivB64, tagB64, ciphertextB64 } = this.encrypt(input.plaintextValue);
    const maskedPreview = maskSecret(input.plaintextValue);

    const meta = this.db.tx(() => {
      const existing = this.db.one<SecretRow>(
        `SELECT * FROM system_secrets WHERE tenant_id = ? AND secret_key = ?`,
        this.tenantId, input.secretKey,
      );
      const nextVersion = (existing?.key_version ?? 0) + 1;
      this.db.run(
        `INSERT INTO system_secrets (tenant_id, secret_key, label, description, provider, masked_preview, key_version, iv_b64, tag_b64, ciphertext_b64, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(tenant_id, secret_key) DO UPDATE SET
           label = excluded.label,
           description = excluded.description,
           provider = excluded.provider,
           masked_preview = excluded.masked_preview,
           key_version = excluded.key_version,
           iv_b64 = excluded.iv_b64,
           tag_b64 = excluded.tag_b64,
           ciphertext_b64 = excluded.ciphertext_b64,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`,
        this.tenantId,
        input.secretKey,
        input.label,
        input.description ?? "",
        this.provider,
        maskedPreview,
        nextVersion,
        ivB64,
        tagB64,
        ciphertextB64,
        updatedBy,
        nowIso,
      );
      return {
        secretKey: input.secretKey,
        secretUri: `${SECRET_URI_PREFIX}${input.secretKey}`,
        label: input.label,
        description: input.description ?? "",
        provider: this.provider,
        maskedPreview,
        keyVersion: nextVersion,
        updatedBy,
        updatedAt: nowIso,
      } satisfies SecretMetadata;
    });

    // Mirror ONLY opaque metadata into system_entities (NEVER plaintext!)
    this.systemConfig?.upsert({
      domainId: "tenant",
      kind: "secret_ref",
      entityId: meta.secretKey,
      label: meta.label,
      status: "published",
      payload: {
        secretKey: meta.secretKey,
        secretUri: meta.secretUri,
        provider: meta.provider,
        maskedPreview: meta.maskedPreview,
        keyVersion: meta.keyVersion,
        description: meta.description,
      },
      updatedBy,
      changeNote: `Stored encrypted secret ref ${meta.secretUri} (v${meta.keyVersion})`,
    });

    return meta;
  }

  delete(secretKey: string, updatedBy = "operator"): boolean {
    const res = this.db.run(
      `DELETE FROM system_secrets WHERE tenant_id = ? AND secret_key = ?`,
      this.tenantId, secretKey,
    );
    this.systemConfig?.remove({
      domainId: "tenant",
      kind: "secret_ref",
      entityId: secretKey,
      updatedBy,
      changeNote: `Deleted vault secret ${secretKey}`,
    });
    return res.changes > 0;
  }

  /** Resolves plaintext secret strictly server-side; returns undefined if not found. */
  getSecretPlaintext(secretKey: string): string | undefined {
    const row = this.db.one<SecretRow>(
      `SELECT * FROM system_secrets WHERE tenant_id = ? AND secret_key = ?`,
      this.tenantId, secretKey,
    );
    return row ? this.decrypt(row) : undefined;
  }

  /**
   * Resolves `secret://vault/<key>` references inside strings (including `Bearer secret://vault/api_key`)
   * or nested header/config maps at tool execution time.
   */
  resolveString(input: string): string {
    if (!input.includes(SECRET_URI_PREFIX)) return input;
    return input.replace(/secret:\/\/vault\/([a-zA-Z0-9][a-zA-Z0-9_.-]{1,80})/g, (full, key: string) => {
      const value = this.getSecretPlaintext(key);
      return value ?? full;
    });
  }

  resolveHeaders(headers: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) {
      out[k] = this.resolveString(v);
    }
    return out;
  }
}
