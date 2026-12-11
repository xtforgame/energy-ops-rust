ALTER TABLE tbl_energy_ef_task DROP CONSTRAINT tbl_energy_ef_task_state_check;
ALTER TABLE tbl_energy_ef_task ADD CONSTRAINT tbl_energy_ef_task_state_check CHECK (state IN ('queued','claimed','awaiting_manual_submit','needs_attention','superseded','closed','cancelled','submitting','submitted','submission_unknown'));
