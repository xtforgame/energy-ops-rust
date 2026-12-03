CREATE TABLE tbl_energy_ef_task (
 id bigserial PRIMARY KEY,
 organization_id bigint NOT NULL,
 subject_key text NOT NULL,
 revision text NOT NULL,
 payload jsonb NOT NULL,
 state text NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','claimed','awaiting_manual_submit','needs_attention','superseded')),
 worker text,
 claim_token text,
 claimed_at timestamptz,
 result jsonb,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (organization_id,subject_key,revision)
);
CREATE INDEX ON tbl_energy_ef_task (organization_id,state,id);
