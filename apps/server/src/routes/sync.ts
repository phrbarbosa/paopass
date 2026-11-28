import { Hono } from "hono";
import * as v from "valibot";
import type { HonoEnv } from "../env.ts";
import { requireTwoFactor } from "../lib/config.ts";
import { json, nonNegInt, uuid } from "../lib/schema.ts";

export const PAGE = 500;

const SyncReq = v.strictObject({
  /** Last vault rev the client has fully applied, per vault. Missing = never synced. */
  vaults: v.pipe(
    v.record(uuid, nonNegInt),
    v.check((r) => Object.keys(r).length <= 200, "too many vaults"),
  ),
});

interface VaultRow {
  id: string;
  kind: string;
  owner_id: string;
  rev: number;
  key_version: number;
  meta: string;
  manifest: string | null;
  manifest_version: number;
  role: string;
  sealed_key: string;
  member_key_version: number;
  purged_rev: number;
}

interface ItemRow {
  id: string;
  rev: number;
  version: number;
  key_version: number;
  wrapped_key: string | null;
  content: string | null;
  created_at: number;
  updated_at: number;
  trashed_at: number | null;
  deleted_at: number | null;
}

/**
 * Delta sync. The client sends its cursor per vault; the server returns vault metadata and
 * every item whose rev is newer (tombstones included), at most PAGE items per vault per call.
 * When `more` is true the client applies the page, advances its cursor to `cursor`, and asks again.
 */
export const sync = new Hono<HonoEnv>();

sync.post("/", async (c) => {
  const { userId } = c.get("auth");
  const body = await json(c.req.raw, SyncReq);
  const db = c.env.DB;

  const [acct, memberships] = await db.batch([
    db
      .prepare(
        "SELECT account_rev, email, role, (EXISTS (SELECT 1 FROM twofa t WHERE t.user_id = users.id) OR EXISTS (SELECT 1 FROM webauthn_credentials w WHERE w.user_id = users.id)) AS second_factor FROM users WHERE id = ?",
      )
      .bind(userId),
    db
      .prepare(
        `SELECT v.id, v.kind, v.owner_id, v.rev, v.key_version, v.meta, v.manifest, v.manifest_version, v.purged_rev,
                m.role, m.sealed_key, m.key_version AS member_key_version
         FROM vault_members m JOIN vaults v ON v.id = m.vault_id
         WHERE m.user_id = ? AND v.deleted_at IS NULL`,
      )
      .bind(userId),
  ]);
  const account = acct!.results[0] as { account_rev: number; email: string; role: string; second_factor: number };
  const rows = memberships!.results as unknown as VaultRow[];

  // A cursor older than a purged tombstone missed a deletion: that vault must be fetched from scratch.
  const stale = rows.filter((r) => (body.vaults[r.id] ?? 0) > 0 && body.vaults[r.id]! < r.purged_rev).map((r) => r.id);
  if (stale.length) return c.json({ resync_required: true, stale });

  const changed = rows.filter((r) => (body.vaults[r.id] ?? 0) < r.rev);
  const itemResults = changed.length
    ? await db.batch(
        changed.map((r) =>
          db
            .prepare(
              `SELECT id, rev, version, key_version, wrapped_key, content, created_at, updated_at, trashed_at, deleted_at
               FROM items WHERE vault_id = ? AND rev > ? ORDER BY rev LIMIT ?`,
            )
            .bind(r.id, body.vaults[r.id] ?? 0, PAGE + 1),
        ),
      )
    : [];

  const known = new Set(rows.map((r) => r.id));
  const vaultsOut = changed.map((r, i) => {
    let items = itemResults[i]!.results as unknown as ItemRow[];
    const more = items.length > PAGE;
    if (more) items = items.slice(0, PAGE);
    return {
      id: r.id,
      kind: r.kind,
      ownerId: r.owner_id,
      rev: r.rev,
      keyVersion: r.key_version,
      role: r.role,
      sealedKey: r.sealed_key,
      memberKeyVersion: r.member_key_version,
      meta: r.meta,
      manifest: r.manifest,
      manifestVersion: r.manifest_version,
      more,
      /** Where the client's cursor should be after applying this page. */
      cursor: more ? items[items.length - 1]!.rev : r.rev,
      items: items.map((it) => ({
        id: it.id,
        rev: it.rev,
        version: it.version,
        keyVersion: it.key_version,
        wrappedKey: it.wrapped_key,
        content: it.content,
        createdAt: it.created_at,
        updatedAt: it.updated_at,
        trashedAt: it.trashed_at,
        deleted: it.deleted_at !== null,
      })),
    };
  });

  return c.json({
    account: { rev: account.account_rev, email: account.email, role: account.role },
    vaults: vaultsOut,
    unchanged: rows.filter((r) => !changed.includes(r)).map((r) => r.id),
    removed: Object.keys(body.vaults).filter((id) => !known.has(id)),
    serverTime: Date.now(),
    ...(requireTwoFactor(c.env) && !account.second_factor ? { twofa_required: true } : {}),
  });
});
