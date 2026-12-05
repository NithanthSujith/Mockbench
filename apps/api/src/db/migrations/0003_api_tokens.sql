CREATE TABLE "api_tokens" (
	"id" uuid PRIMARY KEY DEFAULT uuid_v7() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"prefix" text NOT NULL,
	"token_hash" text NOT NULL,
	"scopes" text[] NOT NULL,
	"expires_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "api_tokens_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "api_tokens_name_length" CHECK (char_length("api_tokens"."name") between 1 and 60),
	CONSTRAINT "api_tokens_scopes_valid" CHECK ("api_tokens"."scopes" <@ array['read','draft','deploy']::text[] and 'read' = any("api_tokens"."scopes"))
);
--> statement-breakpoint
ALTER TABLE "deployments" ADD COLUMN "deployed_by_token_id" uuid;--> statement-breakpoint
ALTER TABLE "versions" ADD COLUMN "created_by_token_id" uuid;--> statement-breakpoint
ALTER TABLE "api_tokens" ADD CONSTRAINT "api_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_tokens_user_active_idx" ON "api_tokens" USING btree ("user_id") WHERE "api_tokens"."revoked_at" is null;--> statement-breakpoint
ALTER TABLE "deployments" ADD CONSTRAINT "deployments_deployed_by_token_id_api_tokens_id_fk" FOREIGN KEY ("deployed_by_token_id") REFERENCES "public"."api_tokens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "versions" ADD CONSTRAINT "versions_created_by_token_id_api_tokens_id_fk" FOREIGN KEY ("created_by_token_id") REFERENCES "public"."api_tokens"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- ADR 0023: versions stay immutable, except the FK clean-ups that set created_by or
-- created_by_token_id to null when the referenced user or API token is deleted.
CREATE OR REPLACE FUNCTION versions_reject_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF ((OLD.created_by IS NOT NULL AND NEW.created_by IS NULL)
      OR (OLD.created_by_token_id IS NOT NULL AND NEW.created_by_token_id IS NULL))
     AND (to_jsonb(NEW) - 'created_by' - 'created_by_token_id')
       = (to_jsonb(OLD) - 'created_by' - 'created_by_token_id')
     AND (NEW.created_by IS NULL OR NEW.created_by = OLD.created_by)
     AND (NEW.created_by_token_id IS NULL OR NEW.created_by_token_id = OLD.created_by_token_id) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'versions are immutable (id %)', OLD.id USING ERRCODE = 'restrict_violation';
END;
$$;
