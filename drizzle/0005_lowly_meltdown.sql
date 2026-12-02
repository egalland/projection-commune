CREATE TABLE `direct_signals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`sender` text NOT NULL,
	`recipient` text NOT NULL,
	`clip` text NOT NULL,
	`type` text NOT NULL,
	`sdp` text NOT NULL,
	`at` integer NOT NULL,
	FOREIGN KEY (`code`) REFERENCES `rooms`(`code`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `direct_signals_recipient` ON `direct_signals` (`code`,`recipient`,`clip`,`id`);--> statement-breakpoint
CREATE INDEX `direct_signals_age` ON `direct_signals` (`at`);--> statement-breakpoint
ALTER TABLE `members` ADD `direct_id` text;