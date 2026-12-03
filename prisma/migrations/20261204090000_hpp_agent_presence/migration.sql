ALTER TABLE "desktop_agent_devices"
 ADD COLUMN "runtimeState" VARCHAR(24),
 ADD CONSTRAINT "desktop_agent_runtime_state_check"
 CHECK ("runtimeState" IN ('READY','WAITING_LOGIN','SAP_BLOCKED','RUNNING'));
