ALTER TABLE `room_board_items` ADD `writer` text;--> statement-breakpoint
ALTER TABLE `room_board_items` ADD `revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `room_board_items_revision` ON `room_board_items` (`code`,`revision`);--> statement-breakpoint
ALTER TABLE `rooms` ADD `board_generation` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `rooms` ADD `board_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `rooms` ADD `board_full_revision` integer DEFAULT 0 NOT NULL;