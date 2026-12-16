-- ERP 發票獨立於 EF 任務與電費單原件，開票時間以台灣當地時間記錄。
ALTER TABLE tbl_energy_attachment ADD COLUMN invoice_bill_id bigint REFERENCES tbl_energy_bill(id);
ALTER TABLE tbl_energy_attachment DROP CONSTRAINT energy_attachment_owner_chk;
ALTER TABLE tbl_energy_attachment ADD CONSTRAINT energy_attachment_owner_chk
 CHECK (execution_id IS NOT NULL OR ingest_batch_id IS NOT NULL OR contract_id IS NOT NULL OR rent_station_id IS NOT NULL OR invoice_bill_id IS NOT NULL);
CREATE UNIQUE INDEX energy_bill_invoice_hash ON tbl_energy_attachment(organization_id, invoice_bill_id, hash)
 WHERE invoice_bill_id IS NOT NULL AND deleted_at IS NULL AND status='active';
