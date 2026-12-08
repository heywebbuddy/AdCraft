CREATE TABLE "ad_teardowns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"brand_id" uuid,
	"created_by" uuid,
	"competitor" text,
	"platform" text,
	"ad_text" text NOT NULL,
	"landing" jsonb,
	"analysis" jsonb NOT NULL,
	"model" text,
	"brief_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "copy_tests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"created_by" uuid,
	"data" jsonb NOT NULL,
	"model" text,
	"winner_key" text,
	"decided_at" timestamp with time zone,
	"decided_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ad_teardowns" ADD CONSTRAINT "ad_teardowns_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_teardowns" ADD CONSTRAINT "ad_teardowns_brand_id_brands_id_fk" FOREIGN KEY ("brand_id") REFERENCES "public"."brands"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_teardowns" ADD CONSTRAINT "ad_teardowns_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ad_teardowns" ADD CONSTRAINT "ad_teardowns_brief_id_briefs_id_fk" FOREIGN KEY ("brief_id") REFERENCES "public"."briefs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copy_tests" ADD CONSTRAINT "copy_tests_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copy_tests" ADD CONSTRAINT "copy_tests_concept_id_concepts_id_fk" FOREIGN KEY ("concept_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copy_tests" ADD CONSTRAINT "copy_tests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "copy_tests" ADD CONSTRAINT "copy_tests_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ad_teardowns_org_created_idx" ON "ad_teardowns" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "ad_teardowns_brand_idx" ON "ad_teardowns" USING btree ("brand_id");--> statement-breakpoint
CREATE INDEX "copy_tests_concept_idx" ON "copy_tests" USING btree ("concept_id","created_at");--> statement-breakpoint
CREATE INDEX "copy_tests_org_idx" ON "copy_tests" USING btree ("org_id");