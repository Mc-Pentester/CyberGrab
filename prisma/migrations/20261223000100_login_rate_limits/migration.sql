CREATE TABLE "login_rate_limits" (
    "key_hash" VARCHAR(64) NOT NULL,
    "window_started_at" TIMESTAMPTZ(6) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMPTZ(6) NOT NULL,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    CONSTRAINT "login_rate_limits_pkey" PRIMARY KEY ("key_hash"),
    CONSTRAINT "login_rate_limits_attempts_nonnegative" CHECK ("attempts" >= 0)
);

CREATE INDEX "login_rate_limits_expires_at_idx"
ON "login_rate_limits"("expires_at");
