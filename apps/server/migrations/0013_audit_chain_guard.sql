-- An audit insert whose prev_hash is not the user's current chain head aborts, and with it the
-- whole D1 batch (the action and its event stay atomic). Before, the insert was merely
-- conditional, so a writer that lost a race inserted nothing and its event (e.g. 2fa.disabled)
-- was silently dropped. The server re-reads the head and retries (lib/audit.ts). No extra writes.
CREATE TRIGGER audit_chain_head BEFORE INSERT ON audit_log
WHEN NEW.prev_hash IS NOT COALESCE((SELECT hash FROM audit_log WHERE user_id IS NEW.user_id ORDER BY id DESC LIMIT 1), '')
BEGIN
  SELECT RAISE(ABORT, 'audit_chain_moved');
END;
