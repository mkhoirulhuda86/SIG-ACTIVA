ALTER TABLE public.accruals ADD COLUMN "costCenterAllocations" jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.accruals ADD CONSTRAINT accrual_cost_center_allocations_array CHECK (jsonb_typeof("costCenterAllocations") = 'array');
