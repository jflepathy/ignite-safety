-- CreateTable
CREATE TABLE "outlook_connections" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "refreshTokenEnc" TEXT NOT NULL,
    "accessTokenEnc" TEXT,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "outlook_connections_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "outlook_connections_userId_key" ON "outlook_connections"("userId");
