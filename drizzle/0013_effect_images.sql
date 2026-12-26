CREATE TABLE `room_effect_images` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`owner` text NOT NULL,
	`expires_at` integer NOT NULL,
	FOREIGN KEY (`code`) REFERENCES `rooms`(`code`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `room_effect_images_owner` ON `room_effect_images` (`code`,`owner`);--> statement-breakpoint
CREATE INDEX `room_effect_images_expiry` ON `room_effect_images` (`expires_at`);--> statement-breakpoint
ALTER TABLE `room_effects` ADD `copies` integer;--> statement-breakpoint
ALTER TABLE `room_effects` ADD `image` text;