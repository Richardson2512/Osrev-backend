-- CreateTable
CREATE TABLE "Contract" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "dealId" TEXT,
    "accountId" TEXT,
    "ownerId" TEXT,
    "title" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "value" DECIMAL(14,2),
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "fileUrl" TEXT,
    "sentAt" TIMESTAMP(3),
    "signedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Contract_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CanvasPage" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "parentId" TEXT,
    "title" TEXT NOT NULL,
    "icon" TEXT,
    "refType" TEXT,
    "refId" TEXT,
    "authorType" TEXT NOT NULL DEFAULT 'USER',
    "knowledgeSource" BOOLEAN NOT NULL DEFAULT false,
    "body" JSONB NOT NULL DEFAULT '{}',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CanvasPage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CanvasProject" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "ownerId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "health" TEXT NOT NULL DEFAULT 'on_track',
    "dueAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CanvasProject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CanvasTask" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "projectId" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "assigneeId" TEXT,
    "creatorType" TEXT NOT NULL DEFAULT 'user',
    "status" TEXT NOT NULL DEFAULT 'todo',
    "dueAt" TIMESTAMP(3),
    "linkedType" TEXT,
    "linkedId" TEXT,
    "guests" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CanvasTask_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Contract_orgId_status_idx" ON "Contract"("orgId", "status");

-- CreateIndex
CREATE INDEX "Contract_orgId_dealId_idx" ON "Contract"("orgId", "dealId");

-- CreateIndex
CREATE INDEX "CanvasPage_orgId_parentId_idx" ON "CanvasPage"("orgId", "parentId");

-- CreateIndex
CREATE INDEX "CanvasPage_orgId_refType_refId_idx" ON "CanvasPage"("orgId", "refType", "refId");

-- CreateIndex
CREATE INDEX "CanvasProject_orgId_status_idx" ON "CanvasProject"("orgId", "status");

-- CreateIndex
CREATE INDEX "CanvasTask_orgId_status_idx" ON "CanvasTask"("orgId", "status");

-- CreateIndex
CREATE INDEX "CanvasTask_orgId_assigneeId_idx" ON "CanvasTask"("orgId", "assigneeId");

-- CreateIndex
CREATE INDEX "CanvasTask_orgId_projectId_idx" ON "CanvasTask"("orgId", "projectId");

-- AddForeignKey
ALTER TABLE "CanvasTask" ADD CONSTRAINT "CanvasTask_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "CanvasProject"("id") ON DELETE SET NULL ON UPDATE CASCADE;
