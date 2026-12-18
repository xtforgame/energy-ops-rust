CREATE TABLE tbl_energy_invoice_archive (
 task_id bigint PRIMARY KEY REFERENCES tbl_energy_ef_task(id),
 organization_id bigint NOT NULL REFERENCES tbl_organization(id),
 revision text NOT NULL,
 state text NOT NULL CHECK (state IN ('archived','retry')),
 result jsonb NOT NULL,
 retry_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
