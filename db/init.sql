-- ============================================
-- Full current schema for a NEW, EMPTY database.
-- Equals db/schema.sql + db/complete-schema.sql + db/migrations/001..006.
-- Run with: npm run db:setup
-- Safe to re-run: every statement is CREATE TABLE IF NOT EXISTS.
-- ============================================

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(255) PRIMARY KEY COMMENT 'Clerk user ID',
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) NOT NULL COMMENT 'Not unique on purpose, see migration 006',
  premium_user BOOLEAN DEFAULT false,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  INDEX idx_email (email),
  INDEX idx_premium (premium_user),
  INDEX idx_created_at (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS interviews (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(255) NOT NULL,
  role VARCHAR(255) NOT NULL,
  type VARCHAR(100) NOT NULL,
  level VARCHAR(100) NOT NULL,
  techstack JSON NOT NULL,
  questions JSON NOT NULL,
  finalized BOOLEAN DEFAULT false,
  cover_image VARCHAR(255) DEFAULT NULL,
  company_name VARCHAR(255) DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  generation_method VARCHAR(10) NOT NULL DEFAULT 'form' COMMENT 'form | call',
  used_resume BOOLEAN NOT NULL DEFAULT false COMMENT 'Private to creator when true',

  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,

  INDEX idx_user_id (user_id),
  INDEX idx_finalized_created (finalized, created_at DESC),
  INDEX idx_user_finalized_created (user_id, finalized, created_at DESC),
  INDEX idx_created_at (created_at DESC),
  INDEX idx_company_name (company_name),
  INDEX idx_interviews_user_method (user_id, generation_method)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS feedbacks (
  id VARCHAR(36) PRIMARY KEY,
  interview_id VARCHAR(36) NOT NULL,
  user_id VARCHAR(255) NOT NULL,
  total_score INT NOT NULL,
  category_scores JSON NOT NULL,
  strengths JSON NOT NULL,
  areas_for_improvement JSON NOT NULL,
  final_assessment TEXT NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  transcript JSON NULL COMMENT 'Full session transcript: [{role, content}, ...]',

  FOREIGN KEY (interview_id) REFERENCES interviews(id) ON DELETE CASCADE,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,

  INDEX idx_interview_id (interview_id),
  INDEX idx_user_id (user_id),
  INDEX idx_interview_user (interview_id, user_id),
  INDEX idx_created_at (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_interviews (
  user_id VARCHAR(255) NOT NULL,
  interview_id VARCHAR(36) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (user_id, interview_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (interview_id) REFERENCES interviews(id) ON DELETE CASCADE,

  INDEX idx_user_id (user_id),
  INDEX idx_interview_id (interview_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_feedbacks (
  user_id VARCHAR(255) NOT NULL,
  feedback_id VARCHAR(36) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

  PRIMARY KEY (user_id, feedback_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (feedback_id) REFERENCES feedbacks(id) ON DELETE CASCADE,

  INDEX idx_user_id (user_id),
  INDEX idx_feedback_id (feedback_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_vapi_keys (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id VARCHAR(255) NOT NULL UNIQUE,
  encrypted_api_key TEXT NOT NULL,
  web_token TEXT DEFAULT NULL,
  assistant_id VARCHAR(255) DEFAULT NULL,
  tool_id VARCHAR(255) DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  INDEX idx_user_id (user_id),
  INDEX idx_created_at (created_at),
  CONSTRAINT fk_vapi_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS vapi_audit_log (
  id INT AUTO_INCREMENT PRIMARY KEY,
  user_id VARCHAR(255) NOT NULL,
  action VARCHAR(50) NOT NULL,
  resource_type VARCHAR(50) DEFAULT NULL,
  resource_id VARCHAR(255) DEFAULT NULL,
  status VARCHAR(20) NOT NULL,
  error_message TEXT DEFAULT NULL,
  metadata JSON DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

  INDEX idx_user_id (user_id),
  INDEX idx_action (action),
  INDEX idx_created_at (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_resumes (
  id VARCHAR(36) NOT NULL PRIMARY KEY,
  user_id VARCHAR(255) NOT NULL,
  raw_text LONGTEXT NOT NULL,
  parsed_role VARCHAR(255) DEFAULT NULL,
  parsed_level VARCHAR(100) DEFAULT NULL,
  parsed_skills JSON DEFAULT NULL,
  parsed_summary TEXT DEFAULT NULL,
  file_name VARCHAR(255) DEFAULT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  UNIQUE KEY uq_user_resume (user_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  INDEX idx_user_id (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS user_subscriptions (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(255) NOT NULL UNIQUE,
  provider VARCHAR(20) NOT NULL DEFAULT 'stripe',
  provider_customer_id VARCHAR(255) NOT NULL,
  provider_subscription_id VARCHAR(255) NOT NULL UNIQUE,
  status VARCHAR(50) NOT NULL,
  plan VARCHAR(50) NOT NULL DEFAULT 'pro',
  current_period_start DATETIME NULL,
  current_period_end DATETIME NULL,
  cancel_at_period_end BOOLEAN DEFAULT false,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,

  INDEX idx_sub_user (user_id),
  INDEX idx_sub_stripe_customer (provider_customer_id),
  INDEX idx_sub_status (status),
  INDEX idx_sub_period_end (current_period_end)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS resume_reviews (
  id VARCHAR(36) PRIMARY KEY,
  user_id VARCHAR(255) NOT NULL,
  target_role VARCHAR(255) NULL,
  ats_score INT NOT NULL,
  summary TEXT NOT NULL,
  strengths JSON NOT NULL,
  issues JSON NOT NULL,
  bullet_rewrites JSON NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

  INDEX idx_resume_reviews_user (user_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
