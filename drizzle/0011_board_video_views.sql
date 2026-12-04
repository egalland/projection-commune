CREATE TABLE `room_board_video_views` (
	`asset_id` text NOT NULL,
	`token` text NOT NULL,
	PRIMARY KEY(`asset_id`, `token`),
	FOREIGN KEY (`asset_id`) REFERENCES `room_board_assets`(`id`) ON UPDATE no action ON DELETE cascade
);
