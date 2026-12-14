ALTER TYPE "WaitlistStatus" ADD VALUE 'FULFILLED';

ALTER TABLE "Venue"
ADD COLUMN "premiumRows" INTEGER NOT NULL DEFAULT 3,
ADD COLUMN "standardRows" INTEGER NOT NULL DEFAULT 3;

UPDATE "Venue"
SET "premiumRows" = LEAST(3, "totalRows"),
    "standardRows" = LEAST(3, GREATEST(0, "totalRows" - LEAST(3, "totalRows")));

ALTER TABLE "Seat"
ADD COLUMN "heldUntil" TIMESTAMP(3);

ALTER TABLE "WaitlistEntry"
ADD COLUMN "offeredSeatId" TEXT,
ADD COLUMN "offerExpiresAt" TIMESTAMP(3);

CREATE INDEX "Seat_status_heldUntil_idx" ON "Seat"("status", "heldUntil");
CREATE INDEX "WaitlistEntry_offeredSeatId_status_offerExpiresAt_idx"
ON "WaitlistEntry"("offeredSeatId", "status", "offerExpiresAt");
