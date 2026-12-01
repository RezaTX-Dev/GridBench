CREATE TABLE `comparison_runs` (
	`id` varchar(36) NOT NULL,
	`status` varchar(24) NOT NULL,
	`caseName` varchar(128) NOT NULL,
	`busCount` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`summaryJson` text,
	`resultJson` text,
	`errorMessage` text,
	CONSTRAINT `comparison_runs_id` PRIMARY KEY(`id`)
);
