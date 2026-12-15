#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
tag=eo-access-$$
# 測試只使用自行建立的資料庫與物件儲存，埠占用時直接停止。
docker run --rm -d --name "$tag-pg" -p 127.0.0.1:56432:5432 -e POSTGRES_USER=energy -e POSTGRES_PASSWORD=energy postgres:18
trap 'docker stop "$tag-pg" "$tag-s3" >/dev/null 2>&1 || true' EXIT
docker run --rm -d --name "$tag-s3" -p 127.0.0.1:56900:9000 -e MINIO_ROOT_USER=energyminio -e MINIO_ROOT_PASSWORD=energyminio-secret local/minio:2025-04-22-source server /data
unset EO_GATEWAY_KEY EO_TEST_S3_BUCKET EO_TEST_S3_ACCESS_KEY EO_TEST_S3_SECRET_KEY
export EO_TEST_ADMIN_DATABASE_URL=postgres://energy:energy@127.0.0.1:56432/postgres EO_TEST_S3_ENDPOINT=http://127.0.0.1:56900
sleep 4
cargo test --offline --test all secure_gateway_approved_task -- --ignored --nocapture
cargo test --offline --test all energy_ef_tasks:: -- platform:: --test-threads=2
