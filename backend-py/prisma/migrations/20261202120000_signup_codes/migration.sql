-- AlterTable
ALTER TABLE "users" ADD COLUMN "emailVerifiedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "signup_codes" (
    "id" VARCHAR(24) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "codeHash" VARCHAR(64) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "ip" VARCHAR(64),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "signup_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "signup_codes_email_createdAt_idx" ON "signup_codes"("email", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "signup_codes_expiresAt_idx" ON "signup_codes"("expiresAt");
