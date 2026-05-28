-- CreateEnum
CREATE TYPE "SeniorityLevel" AS ENUM ('EMPLOYEE', 'MANAGER', 'DIRECTOR', 'VP', 'C_SUITE');

-- CreateEnum
CREATE TYPE "Capability" AS ENUM ('VIEW', 'USE', 'EDIT', 'CONFIGURE');

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "isOwner" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "managerId" TEXT,
ADD COLUMN     "seniorityLevel" "SeniorityLevel" NOT NULL DEFAULT 'EMPLOYEE',
ADD COLUMN     "teamId" TEXT;

-- CreateTable
CREATE TABLE "DomainRole" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "capability" "Capability" NOT NULL DEFAULT 'USE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DomainRole_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Gate" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "setByUserId" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL,
    "resourceId" TEXT,
    "module" TEXT,
    "field" TEXT,
    "restrictFrom" TEXT NOT NULL DEFAULT 'BELOW',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Gate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DomainRole_orgId_domain_idx" ON "DomainRole"("orgId", "domain");

-- CreateIndex
CREATE UNIQUE INDEX "DomainRole_userId_domain_role_key" ON "DomainRole"("userId", "domain", "role");

-- CreateIndex
CREATE INDEX "Gate_orgId_resourceType_resourceId_idx" ON "Gate"("orgId", "resourceType", "resourceId");

-- AddForeignKey
ALTER TABLE "DomainRole" ADD CONSTRAINT "DomainRole_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
