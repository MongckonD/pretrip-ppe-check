-- 0033: "ซ่อน" an employee from the lists (2026-11-30)
-- hidden = 1: the employee stays in the database (its sign-in code, names on old records, the account link all keep working)
-- but is not shown in the Settings employee list, the D-Man / Helper / PPE pickers or the report filters.
-- Used for the admin's own employee row (sign-in code 222222). Set by SQL only, there is no button:
--   UPDATE employees SET hidden = 1 WHERE emp_code = '…';
ALTER TABLE employees ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1));
