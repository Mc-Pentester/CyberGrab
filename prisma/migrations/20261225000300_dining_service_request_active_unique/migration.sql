-- Prevent concurrent requests of the same type for one dining visit.
-- Resolved requests remain in history and do not block a later request.
CREATE UNIQUE INDEX "dining_service_requests_one_active_type_per_visit"
ON "dining_service_requests" ("commerce_id", "dining_visit_id", "type")
WHERE "status" IN ('OPEN', 'ACKNOWLEDGED');
