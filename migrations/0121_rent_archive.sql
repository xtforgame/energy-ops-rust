CREATE TABLE tbl_energy_rent_archive (
 task_id bigint PRIMARY KEY REFERENCES tbl_energy_ef_task(id),
 organization_id bigint NOT NULL REFERENCES tbl_organization(id),
 state text NOT NULL DEFAULT 'queued',
 result jsonb NOT NULL DEFAULT '{}',
 retry_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX rent_archive_pending ON tbl_energy_rent_archive(organization_id,retry_at) WHERE state <> 'archived';
