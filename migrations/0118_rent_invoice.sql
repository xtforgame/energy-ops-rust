-- 代付發票屬於案場，不必新增合約或電費單。
ALTER TABLE tbl_energy_attachment ADD COLUMN rent_station_id bigint REFERENCES tbl_energy_station(id);
ALTER TABLE tbl_energy_attachment DROP CONSTRAINT energy_attachment_owner_chk;
ALTER TABLE tbl_energy_attachment ADD CONSTRAINT energy_attachment_owner_chk
 CHECK (execution_id IS NOT NULL OR ingest_batch_id IS NOT NULL OR contract_id IS NOT NULL OR rent_station_id IS NOT NULL);
CREATE INDEX energy_attachment_rent_station_idx ON tbl_energy_attachment(organization_id, rent_station_id) WHERE rent_station_id IS NOT NULL;
