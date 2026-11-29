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
CREATE TABLE `external_identities` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`user_id` bigint unsigned NOT NULL,
	`identity_digest` varchar(64) NOT NULL,
	`provider` varchar(16) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `external_identities_id` PRIMARY KEY(`id`),
	CONSTRAINT `external_identities_identity_digest_unique` UNIQUE(`identity_digest`),
	CONSTRAINT `index_external_identities_on_user_and_provider` UNIQUE(`user_id`,`provider`)
);
--> statement-breakpoint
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
CREATE TABLE `oauth_challenges` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`state_digest` varchar(64) NOT NULL,
	`provider` varchar(16) NOT NULL,
	`origin` varchar(255) NOT NULL,
	`verifier` varchar(64) NOT NULL,
	`nonce` varchar(64) NOT NULL,
	`user_id` bigint unsigned,
	`expires_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `oauth_challenges_id` PRIMARY KEY(`id`),
	CONSTRAINT `oauth_challenges_state_digest_unique` UNIQUE(`state_digest`)
);
--> statement-breakpoint
CREATE TABLE `passkeys` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`user_id` bigint unsigned NOT NULL,
	`credential_id` varchar(1024) NOT NULL,
	`credential_hash` varchar(64) NOT NULL,
	`public_key` text NOT NULL,
	`sign_count` bigint unsigned NOT NULL,
	`transports` json NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `passkeys_id` PRIMARY KEY(`id`),
	CONSTRAINT `passkeys_credential_hash_unique` UNIQUE(`credential_hash`)
);
--> statement-breakpoint
CREATE TABLE `project_payments` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`project_id` bigint unsigned NOT NULL,
	`reference` varchar(36) NOT NULL,
	`status` varchar(16) NOT NULL,
	`amount` bigint unsigned NOT NULL,
	`origin` varchar(255) NOT NULL,
	`checkout_id` varchar(255),
	`checkout_url` text,
	`intent_id` varchar(255),
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `project_payments_id` PRIMARY KEY(`id`),
	CONSTRAINT `project_payments_reference_unique` UNIQUE(`reference`),
	CONSTRAINT `project_payments_checkout_id_unique` UNIQUE(`checkout_id`),
	CONSTRAINT `project_payments_intent_id_unique` UNIQUE(`intent_id`)
);
--> statement-breakpoint
CREATE TABLE `projects` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`user_id` bigint unsigned NOT NULL,
	`title` varchar(100) NOT NULL,
	`description` text NOT NULL,
	`category` varchar(32) NOT NULL,
	`budget` bigint unsigned NOT NULL,
	`deadline` varchar(10) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `projects_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`user_id` bigint unsigned NOT NULL,
	`token_digest` varchar(64) NOT NULL,
	`expires_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `sessions_token_digest_unique` UNIQUE(`token_digest`)
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`email` varchar(254) NOT NULL,
	`email_verification_status` varchar(16) NOT NULL DEFAULT 'pending',
	`webauthn_user_id` varchar(64) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `users_id` PRIMARY KEY(`id`),
	CONSTRAINT `users_email_unique` UNIQUE(`email`),
	CONSTRAINT `users_webauthn_user_id_unique` UNIQUE(`webauthn_user_id`)
);
--> statement-breakpoint
CREATE TABLE `webauthn_challenges` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`challenge` varchar(64) NOT NULL,
	`kind` varchar(16) NOT NULL,
	`email` varchar(254),
	`webauthn_user_id` varchar(64),
	`expires_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `webauthn_challenges_id` PRIMARY KEY(`id`),
	CONSTRAINT `webauthn_challenges_challenge_unique` UNIQUE(`challenge`)
);
--> statement-breakpoint
CREATE TABLE `webhook_events` (
	`id` bigint unsigned AUTO_INCREMENT NOT NULL,
	`provider` varchar(32) NOT NULL,
	`external_id` varchar(255) NOT NULL,
	`event_type` varchar(128) NOT NULL,
	`project_id` bigint unsigned,
	`created_at` datetime(3) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	CONSTRAINT `webhook_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `index_webhook_events_on_provider_and_external_id` UNIQUE(`provider`,`external_id`)
);
--> statement-breakpoint
ALTER TABLE `external_identities` ADD CONSTRAINT `external_identities_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `github_repositories` ADD CONSTRAINT `github_repositories_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `oauth_challenges` ADD CONSTRAINT `oauth_challenges_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `passkeys` ADD CONSTRAINT `passkeys_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `project_payments` ADD CONSTRAINT `project_payments_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `projects` ADD CONSTRAINT `projects_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sessions` ADD CONSTRAINT `sessions_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `webhook_events` ADD CONSTRAINT `webhook_events_project_id_projects_id_fk` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `index_email_auth_challenges_on_expires_at` ON `email_auth_challenges` (`expires_at`);--> statement-breakpoint
CREATE INDEX `index_oauth_challenges_on_expires_at` ON `oauth_challenges` (`expires_at`);--> statement-breakpoint
CREATE INDEX `index_passkeys_on_user_id` ON `passkeys` (`user_id`);--> statement-breakpoint
CREATE INDEX `index_project_payments_on_project_id` ON `project_payments` (`project_id`);--> statement-breakpoint
CREATE INDEX `index_projects_on_user_id` ON `projects` (`user_id`);--> statement-breakpoint
CREATE INDEX `index_sessions_on_user_id` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `index_sessions_on_expires_at` ON `sessions` (`expires_at`);--> statement-breakpoint
CREATE INDEX `index_webauthn_challenges_on_expires_at` ON `webauthn_challenges` (`expires_at`);--> statement-breakpoint
CREATE INDEX `index_webhook_events_on_project_id` ON `webhook_events` (`project_id`);