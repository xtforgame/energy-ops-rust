-- Calculated period identity is independent of approval and EF submission.
CREATE TABLE tbl_energy_rent_schedule_period (
 id bigserial PRIMARY KEY,
 organization_id bigint NOT NULL REFERENCES tbl_organization(id),
 station_id bigint NOT NULL REFERENCES tbl_energy_station(id),
 rule_id bigint NOT NULL REFERENCES tbl_energy_station_rent_rule(id),
 period_start date NOT NULL,
 period_end date NOT NULL,
 rule_version integer NOT NULL,
 calculation_snapshot jsonb NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(organization_id,rule_id,period_start),
 CHECK(period_end>=period_start)
);
CREATE INDEX energy_rent_schedule_station ON tbl_energy_rent_schedule_period(organization_id,station_id,period_start);
CREATE UNIQUE INDEX energy_generated_calendar_key ON tbl_energy_calendar_event(organization_id,(data->>'generatedKey')) WHERE deleted_at IS NULL AND data ? 'generatedKey';
