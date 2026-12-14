-- Only run against an isolated TiDB 8.5 learning cluster.
CREATE DATABASE IF NOT EXISTS learning_tidb;
CREATE TABLE IF NOT EXISTS learning_tidb.accounts (
  id BIGINT PRIMARY KEY CLUSTERED,
  tenant_id BIGINT NOT NULL,
  balance DECIMAL(18,2) NOT NULL,
  updated_at DATETIME NOT NULL,
  KEY idx_tenant_time (tenant_id, updated_at, id)
);

-- Safe to repeat only in this dedicated learning table: existing rows are not changed.
INSERT IGNORE INTO learning_tidb.accounts VALUES
  (1, 7, 100.00, '2026-01-01 00:00:00'),
  (2, 7, 200.00, '2026-01-02 00:00:00'),
  (3, 8, 300.00, '2026-01-03 00:00:00');

SELECT id, tenant_id, balance FROM learning_tidb.accounts ORDER BY id;
EXPLAIN
SELECT id, updated_at
FROM learning_tidb.accounts
WHERE tenant_id = 7 AND updated_at >= '2026-01-01 00:00:00'
ORDER BY updated_at, id
LIMIT 20;
