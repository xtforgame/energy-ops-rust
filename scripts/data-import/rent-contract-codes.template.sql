\set ON_ERROR_STOP on
BEGIN;
CREATE TEMP TABLE rent_code_map(project text,calc text,pay text) ON COMMIT DROP;
INSERT INTO rent_code_map SELECT * FROM jsonb_to_recordset('__ROWS__'::jsonb) AS x(project text,calc text,pay text);
CREATE TEMP TABLE rent_code_target ON COMMIT DROP AS
SELECT c.id,c.contract_no,c.rent_calc_code old_calc,c.rent_pay_code old_pay,m.calc,m.pay
FROM tbl_energy_contract c JOIN rent_code_map m ON c.contract_no LIKE 'ASSET:'||m.project||':%'
WHERE c.organization_id=:org AND c.deleted_at IS NULL;
DO $$ BEGIN
 IF EXISTS(SELECT split_part(contract_no,':',2) FROM rent_code_target GROUP BY 1 HAVING count(*)>1) THEN RAISE EXCEPTION 'More than one imported contract matches project; no classification changed'; END IF;
 IF EXISTS(SELECT 1 FROM rent_code_target WHERE (calc IS NOT NULL AND old_calc IS NOT NULL AND old_calc NOT IN ('R-B',calc)) OR (pay IS NOT NULL AND old_pay IS NOT NULL AND old_pay<>pay)) THEN RAISE EXCEPTION 'Existing contract classifications conflict; no classification changed'; END IF;
END $$;
UPDATE tbl_energy_contract c SET rent_calc_code=COALESCE(t.calc,c.rent_calc_code),rent_pay_code=COALESCE(t.pay,c.rent_pay_code)
FROM rent_code_target t WHERE c.id=t.id AND c.organization_id=:org AND (c.rent_calc_code IS DISTINCT FROM COALESCE(t.calc,c.rent_calc_code) OR c.rent_pay_code IS DISTINCT FROM COALESCE(t.pay,c.rent_pay_code));
SELECT t.contract_no,t.old_calc,c.rent_calc_code,t.old_pay,c.rent_pay_code FROM rent_code_target t JOIN tbl_energy_contract c ON c.id=t.id ORDER BY t.contract_no;
COMMIT;
