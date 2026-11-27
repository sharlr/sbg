-- Employment type: drives payroll (unpaid interns / freelancers excluded) and attendance (freelancers: presence from tasks only).
ALTER TABLE employees
  ADD COLUMN employment_type VARCHAR(20) NOT NULL DEFAULT 'PERMANENT'
    CHECK (employment_type IN ('PERMANENT','TEMPORARY','INTERN_PAID','INTERN_UNPAID','FREELANCER')),
  ADD COLUMN contract_end DATE;
