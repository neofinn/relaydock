ALTER TABLE "provider_configs" ADD COLUMN "models" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "provider_configs" ADD COLUMN "models_fetched_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "threads" ADD COLUMN "model" text;