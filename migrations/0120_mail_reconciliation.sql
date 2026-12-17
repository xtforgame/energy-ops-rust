CREATE TABLE tbl_energy_mail_audit (
    organization_id bigint PRIMARY KEY REFERENCES tbl_organization(id),
    report jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
