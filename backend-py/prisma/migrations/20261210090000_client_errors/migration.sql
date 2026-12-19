-- CreateEnum
CREATE TYPE "ClientErrorSource" AS ENUM ('rider_app', 'admin_web');

-- CreateEnum
CREATE TYPE "ClientErrorKind" AS ENUM ('render_crash', 'unhandled_error', 'api_error', 'manual');

-- CreateEnum
CREATE TYPE "ClientErrorStatus" AS ENUM ('open', 'resolved', 'ignored');

-- CreateTable
CREATE TABLE "client_errors" (
    "id" VARCHAR(24) NOT NULL,
    "fingerprint" VARCHAR(64) NOT NULL,
    "source" "ClientErrorSource" NOT NULL,
    "kind" "ClientErrorKind" NOT NULL,
    "message" VARCHAR(500) NOT NULL,
    "stackTop" VARCHAR(2000),
    "screen" VARCHAR(200),
    "appVersion" VARCHAR(40),
    "platform" VARCHAR(40),
    "osVersion" VARCHAR(80),
    "updateId" VARCHAR(64),
    "riderId" VARCHAR(24),
    "count" INTEGER NOT NULL DEFAULT 1,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "ClientErrorStatus" NOT NULL DEFAULT 'open',
    "resolvedAt" TIMESTAMP(3),
    "resolvedBy" VARCHAR(24),
    "seenAt" TIMESTAMP(3),
    "seenBy" VARCHAR(24),

    CONSTRAINT "client_errors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "client_errors_fingerprint_key" ON "client_errors"("fingerprint");

-- CreateIndex
CREATE INDEX "client_errors_status_lastSeenAt_idx" ON "client_errors"("status", "lastSeenAt" DESC);

-- CreateIndex
CREATE INDEX "client_errors_source_lastSeenAt_idx" ON "client_errors"("source", "lastSeenAt" DESC);

-- CreateIndex
CREATE INDEX "client_errors_lastSeenAt_idx" ON "client_errors"("lastSeenAt" DESC);

-- CreateIndex
CREATE INDEX "client_errors_status_seenAt_idx" ON "client_errors"("status", "seenAt");

-- CreateIndex
CREATE INDEX "client_errors_status_resolvedAt_idx" ON "client_errors"("status", "resolvedAt");

-- CreateIndex
CREATE INDEX "client_errors_riderId_idx" ON "client_errors"("riderId");
