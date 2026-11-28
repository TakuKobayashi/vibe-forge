CREATE TABLE `email_auth_challenges` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`email` varchar(254) NOT NULL,
	`token_digest` varchar(64) NOT NULL,
	`code_digest` varchar(64),
	`failed_attempts` int unsigned NOT NULL DEFAULT 0,
	`expires_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `email_auth_challenges_id` PRIMARY KEY(`id`),
	CONSTRAINT `email_auth_challenges_token_digest_unique` UNIQUE(`token_digest`)
);
--> statement-breakpoint
CREATE INDEX `index_email_auth_challenges_on_expires_at` ON `email_auth_challenges` (`expires_at`);