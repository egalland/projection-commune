CREATE TABLE `room_effects` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`at` integer NOT NULL,
	`kind` text NOT NULL,
	`zone` text NOT NULL,
	`x` integer NOT NULL,
	`y` integer NOT NULL,
	FOREIGN KEY (`code`) REFERENCES `rooms`(`code`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `room_effects_recent` ON `room_effects` (`code`,`at`);--> statement-breakpoint
ALTER TABLE `members` ADD `cursor_zone` text;--> statement-breakpoint
ALTER TABLE `members` ADD `cursor_seq` integer;--> statement-breakpoint
ALTER TABLE `members` ADD `cursor_id` text;--> statement-breakpoint
ALTER TABLE `members` ADD `cursor_shared` integer;--> statement-breakpoint
ALTER TABLE `rooms` ADD `active_at` integer;--> statement-breakpoint
ALTER TABLE `rooms` ADD `listed` integer;--> statement-breakpoint
CREATE INDEX `rooms_directory` ON `rooms` (`listed`,`active_at`);