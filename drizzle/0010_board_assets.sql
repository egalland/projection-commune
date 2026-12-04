CREATE TABLE `room_board_assets` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`owner` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`upload_id` text NOT NULL,
	`expires_at` integer,
	`status` text NOT NULL,
	FOREIGN KEY (`code`) REFERENCES `rooms`(`code`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `room_board_assets_room` ON `room_board_assets` (`code`,`status`);--> statement-breakpoint
CREATE INDEX `room_board_assets_expiry` ON `room_board_assets` (`status`,`expires_at`);