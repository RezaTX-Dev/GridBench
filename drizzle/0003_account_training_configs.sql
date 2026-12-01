ALTER TABLE `users` MODIFY COLUMN `openId` varchar(64) NULL;
--> statement-breakpoint
ALTER TABLE `users` ADD COLUMN `accessStatus` enum('pending','approved','rejected') NOT NULL DEFAULT 'pending';
--> statement-breakpoint
ALTER TABLE `comparison_runs` ADD COLUMN `userId` int NULL;
--> statement-breakpoint
ALTER TABLE `comparison_runs` ADD COLUMN `configJson` longtext NULL;
--> statement-breakpoint
CREATE INDEX `comparison_runs_user_created_idx` ON `comparison_runs` (`userId`, `createdAt`);
--> statement-breakpoint
CREATE TABLE `user_credentials` (
  `id` int NOT NULL AUTO_INCREMENT,
  `userId` int NOT NULL,
  `email` varchar(320) NOT NULL,
  `passwordHash` varchar(160) NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT `user_credentials_id` PRIMARY KEY(`id`),
  CONSTRAINT `user_credentials_userId_unique` UNIQUE(`userId`),
  CONSTRAINT `user_credentials_email_unique` UNIQUE(`email`)
);
--> statement-breakpoint
CREATE TABLE `user_sessions` (
  `id` int NOT NULL AUTO_INCREMENT,
  `userId` int NOT NULL,
  `tokenHash` varchar(64) NOT NULL,
  `expiresAt` timestamp NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `user_sessions_id` PRIMARY KEY(`id`),
  CONSTRAINT `user_sessions_tokenHash_unique` UNIQUE(`tokenHash`),
  KEY `user_sessions_userId_idx` (`userId`)
);
--> statement-breakpoint
CREATE TABLE `study_configs` (
  `id` varchar(36) NOT NULL,
  `userId` int NOT NULL,
  `name` varchar(120) NOT NULL,
  `configJson` longtext NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT (now()),
  `updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT `study_configs_id` PRIMARY KEY(`id`),
  KEY `study_configs_userId_updated_idx` (`userId`, `updatedAt`)
);
