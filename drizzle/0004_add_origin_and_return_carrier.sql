ALTER TABLE oneway_fares ADD COLUMN origin TEXT NOT NULL DEFAULT 'TPE';
--> statement-breakpoint
ALTER TABLE return_fares ADD COLUMN origin TEXT NOT NULL DEFAULT 'TPE';
--> statement-breakpoint
ALTER TABLE return_fares ADD COLUMN carrier TEXT NOT NULL DEFAULT 'BR';
--> statement-breakpoint
DROP INDEX oneway_fares_key;
--> statement-breakpoint
CREATE UNIQUE INDEX oneway_fares_key ON oneway_fares (origin, dest, direction, date, carrier);
--> statement-breakpoint
DROP INDEX return_fares_key;
--> statement-breakpoint
CREATE UNIQUE INDEX return_fares_key ON return_fares (origin, dest, carrier, out_date, in_date);
