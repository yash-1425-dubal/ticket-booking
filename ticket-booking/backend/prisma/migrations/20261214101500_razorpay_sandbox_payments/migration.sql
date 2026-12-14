ALTER TABLE "Payment"
ADD COLUMN "providerOrderId" TEXT,
ADD COLUMN "providerPaymentId" TEXT,
ADD COLUMN "providerRefundId" TEXT;

CREATE UNIQUE INDEX "Payment_providerOrderId_key" ON "Payment"("providerOrderId");
CREATE UNIQUE INDEX "Payment_providerPaymentId_key" ON "Payment"("providerPaymentId");
CREATE UNIQUE INDEX "Payment_providerRefundId_key" ON "Payment"("providerRefundId");
