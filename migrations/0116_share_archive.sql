CREATE TABLE tbl_energy_archive_config (
 organization_id bigint PRIMARY KEY REFERENCES tbl_organization(id),
 config jsonb NOT NULL,
 version integer NOT NULL DEFAULT 1,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE tbl_energy_archive_task (
 organization_id bigint NOT NULL REFERENCES tbl_organization(id),
 attachment_id bigint NOT NULL REFERENCES tbl_energy_attachment(id),
 revision text NOT NULL,
 payload jsonb NOT NULL,
 state text NOT NULL DEFAULT 'queued',
 result jsonb,
 token text,
 lease_until timestamptz,
 retry_at timestamptz,
 attempt integer NOT NULL DEFAULT 0,
 updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY (organization_id,attachment_id)
);
