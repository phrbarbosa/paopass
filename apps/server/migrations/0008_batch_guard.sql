-- A statement that inserts into this table aborts its whole D1 batch (CHECK fails), which
-- lets multi-statement writes assert a precondition atomically ("nothing changed since rev N").
CREATE TABLE batch_guard (ok INTEGER NOT NULL CHECK (ok = 0));
