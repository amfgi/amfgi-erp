-- The job a person worked on when no team of that day's schedule covers it. Rows with a team keep using the team's job.
ALTER TABLE "AttendanceEntry" ADD COLUMN "jobId" TEXT;

CREATE INDEX "AttendanceEntry_companyId_jobId_idx" ON "AttendanceEntry"("companyId", "jobId");

ALTER TABLE "AttendanceEntry" ADD CONSTRAINT "AttendanceEntry_companyId_jobId_fkey" FOREIGN KEY ("companyId", "jobId") REFERENCES "Job"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
