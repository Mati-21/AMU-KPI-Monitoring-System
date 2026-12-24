-- Who built a contract. Kept on the contract itself, so it can be shown and used to keep the creator from also
-- signing or rejecting it.
ALTER TABLE "performance_contract" ADD COLUMN "created_by_person_id" UUID;

ALTER TABLE "performance_contract"
  ADD CONSTRAINT "performance_contract_created_by_person_id_fkey"
  FOREIGN KEY ("created_by_person_id") REFERENCES "person"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Contracts made before this column existed take their creator from the audit log, where the creation was recorded
UPDATE "performance_contract" AS c
SET "created_by_person_id" = log."actor_person_id"
FROM (
  SELECT DISTINCT ON ("entity_id") "entity_id", "actor_person_id"
  FROM "audit_log"
  WHERE "action" = 'CONTRACT_CREATED' AND "entity_type" = 'performance_contract' AND "actor_person_id" IS NOT NULL
  ORDER BY "entity_id", "created_at" ASC
) AS log
WHERE log."entity_id" = c."id"::text AND c."created_by_person_id" IS NULL;

CREATE INDEX "performance_contract_created_by_person_id_idx" ON "performance_contract"("created_by_person_id");
