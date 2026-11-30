BEGIN;
WITH repaired AS (
UPDATE tbl_energy_attachment a SET category='taipowerNotice', data=COALESCE(a.data,'{}'::jsonb)||jsonb_build_object('sourceCategoryRepair','20261127-review-ui')
WHERE a.category IS NULL AND a.status='active' AND a.deleted_at IS NULL
AND EXISTS (SELECT 1 FROM tbl_energy_bill b WHERE b.source_attachment_id=a.id AND b.organization_id=a.organization_id AND b.deleted_at IS NULL AND b.doc_type IN ('renewableSurplus','renewableNoSurplus','electricityBill','consumptionBill','consumptionDevice','consumptionDeviceRental'))
RETURNING id,original_filename)
SELECT * FROM repaired;
COMMIT;

