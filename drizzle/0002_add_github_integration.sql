CREATE TABLE `github_repositories` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`project_id` bigint unsigned NOT NULL,
	`repository_id` bigint unsigned,
	`owner` varchar(39) NOT NULL,
	`name` varchar(100) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `github_repositories_id` PRIMARY KEY(`id`),
	CONSTRAINT `github_repositories_project_id_unique` UNIQUE(`project_id`),
	CONSTRAINT `github_repositories_repository_id_unique` UNIQUE(`repository_id`)
);
--> statement-breakpoint
ALTER TABLE `webhook_events` ADD `project_id` bigint unsigned;--> statement-breakpoint
ALTER TABLE `github_repositories` ADD CONSTRAINT `github_repositories_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `webhook_events` ADD CONSTRAINT `webhook_events_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `index_webhook_events_on_project_id` ON `webhook_events` (`project_id`);