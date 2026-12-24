-- A share of a KPI between offices is now a share of its target, not of its improvement. Shares saved before this held
-- improvements, so they are rewritten as the targets the offices were actually given.

-- A share on an office's contract is that office's current target
UPDATE "responsibility_allocation" AS ra
SET "allocated_amount" = t."value"
FROM "kpi_target" AS t
WHERE ra."allocation_type" = 'DISTRIBUTED'
  AND ra."child_assignment_id" IS NOT NULL
  AND t."assignment_id" = ra."child_assignment_id"
  AND t."is_current" = TRUE
  AND t."value" IS NOT NULL;

-- A share not yet on any contract was only a reservation, worked out from an improvement, so it is dropped
DELETE FROM "responsibility_allocation"
WHERE "allocation_type" = 'DISTRIBUTED' AND "child_assignment_id" IS NULL;

-- What an office kept is what is left of its target once the offices below have their shares
UPDATE "responsibility_allocation" AS kept
SET "allocated_amount" = GREATEST(
  0,
  COALESCE(parent_target."value", 0) - COALESCE((
    SELECT SUM(given."allocated_amount")
    FROM "responsibility_allocation" AS given
    WHERE given."parent_assignment_id" = kept."parent_assignment_id" AND given."allocation_type" = 'DISTRIBUTED'
  ), 0)
)
FROM "kpi_target" AS parent_target
WHERE kept."allocation_type" = 'RETAINED'
  AND parent_target."assignment_id" = kept."parent_assignment_id"
  AND parent_target."is_current" = TRUE;
