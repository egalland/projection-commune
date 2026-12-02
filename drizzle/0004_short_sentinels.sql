CREATE TABLE `films` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`owner` text NOT NULL,
	`title` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`upload_id` text NOT NULL,
	`expires_at` integer NOT NULL,
	`ready` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`code`) REFERENCES `rooms`(`code`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `films_expiry` ON `films` (`expires_at`);--> statement-breakpoint
CREATE INDEX `films_room` ON `films` (`code`,`expires_at`);--> statement-breakpoint
ALTER TABLE `members` ADD `media_token` text;