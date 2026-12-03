CREATE TABLE `room_board_items` (
	`code` text NOT NULL,
	`id` text NOT NULL,
	`kind` text NOT NULL,
	`created_at` integer NOT NULL,
	`data` text NOT NULL,
	`image` text,
	PRIMARY KEY(`code`, `id`),
	FOREIGN KEY (`code`) REFERENCES `rooms`(`code`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `room_board_items_kind` ON `room_board_items` (`code`,`kind`);