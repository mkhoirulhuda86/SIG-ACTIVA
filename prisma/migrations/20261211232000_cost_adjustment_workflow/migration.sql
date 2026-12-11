-- Legacy rows are already part of the existing calculation contract.
ALTER TABLE public.cost_adjustments
  ADD COLUMN status text NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN "impactKind" text NOT NULL DEFAULT 'NATURE',
  ADD COLUMN "reviewedById" integer REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN "reviewedAt" timestamp(3),
  ADD CONSTRAINT cost_adjustment_workflow_status CHECK (status IN ('DRAFT','APPROVED','CANCELLED')),
  ADD CONSTRAINT cost_adjustment_impact_kind CHECK ("impactKind" IN ('NATURE','HPP_BASIS_AND_NATURE'));
CREATE INDEX cost_adjustments_period_status_idx ON public.cost_adjustments ("periodId", status);
