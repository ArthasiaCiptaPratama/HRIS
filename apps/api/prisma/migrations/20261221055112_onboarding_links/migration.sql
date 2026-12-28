-- AlterTable
ALTER TABLE "employee"."employees" ADD COLUMN     "onboarding_link_id" UUID;

-- CreateTable
CREATE TABLE "employee"."onboarding_links" (
    "id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "company_id" UUID NOT NULL,
    "employment_status_id" UUID NOT NULL,
    "position_id" UUID NOT NULL,
    "default_join_date" DATE,
    "max_registrations" INTEGER NOT NULL,
    "registration_count" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "closed_at" TIMESTAMPTZ(6),
    "token_hash" VARCHAR(64) NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "onboarding_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee"."onboarding_link_hits" (
    "id" UUID NOT NULL,
    "key_hash" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "onboarding_link_hits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "onboarding_links_token_hash_key" ON "employee"."onboarding_links"("token_hash");

-- CreateIndex
CREATE INDEX "onboarding_links_company_id_idx" ON "employee"."onboarding_links"("company_id");

-- CreateIndex
CREATE INDEX "onboarding_links_employment_status_id_idx" ON "employee"."onboarding_links"("employment_status_id");

-- CreateIndex
CREATE INDEX "onboarding_links_position_id_idx" ON "employee"."onboarding_links"("position_id");

-- CreateIndex
CREATE INDEX "onboarding_links_created_at_idx" ON "employee"."onboarding_links"("created_at");

-- CreateIndex
CREATE INDEX "onboarding_link_hits_key_hash_created_at_idx" ON "employee"."onboarding_link_hits"("key_hash", "created_at");

-- CreateIndex
CREATE INDEX "onboarding_link_hits_created_at_idx" ON "employee"."onboarding_link_hits"("created_at");

-- CreateIndex
CREATE INDEX "employees_onboarding_link_id_idx" ON "employee"."employees"("onboarding_link_id");

-- AddForeignKey
ALTER TABLE "employee"."employees" ADD CONSTRAINT "employees_onboarding_link_id_fkey" FOREIGN KEY ("onboarding_link_id") REFERENCES "employee"."onboarding_links"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee"."onboarding_links" ADD CONSTRAINT "onboarding_links_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "organization"."companies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee"."onboarding_links" ADD CONSTRAINT "onboarding_links_employment_status_id_fkey" FOREIGN KEY ("employment_status_id") REFERENCES "organization"."employment_statuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee"."onboarding_links" ADD CONSTRAINT "onboarding_links_position_id_fkey" FOREIGN KEY ("position_id") REFERENCES "organization"."positions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ONB-D11: kuota link tidak pernah terlampaui (penjaga terakhir di samping kunci baris saat mendaftar).
ALTER TABLE "employee"."onboarding_links"
  ADD CONSTRAINT "onboarding_links_quota_check"
  CHECK ("max_registrations" BETWEEN 1 AND 500 AND "registration_count" BETWEEN 0 AND "max_registrations");
