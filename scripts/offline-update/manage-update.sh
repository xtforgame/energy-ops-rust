#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
release=$(cd -- "$(dirname -- "$0")" && pwd)
action=${1:-check}; target=${2:?Existing installation directory required}; org=${3:-0}; admin_env=${4:-}; selected_backup=${5:-}
[[ "$admin_env" != - ]] || admin_env=''
[[ "$selected_backup" != - ]] || selected_backup=''
platform_image=local/energy-ops:20261127-r2
ocr_image=local/taipower-recognition:20261127-65179f1
helper=$ocr_image
die(){ echo "STOP: $*" >&2; exit 2; }
[[ -d "$target" && -f "$target/compose.yaml" && -f "$target/.env" ]] || die 'Existing compose.yaml/.env missing; do not reinstall.'
target=$(cd -- "$target" && pwd)
[[ "$target" != "$release" ]] || die 'Keep update package separate from existing installation.'
admin_env=${admin_env:-$target/.env}
mkdir -p "$release/reports"
cd "$target"
exec 9>"$target/.energy-update.lock"
flock -n 9 || die 'Another update/import is running for this installation.'
dc(){ docker compose --project-directory "$target" -f "$target/compose.yaml" "$@"; }
docker info >/dev/null; dc config -q
pg=$(dc ps -q postgres); [[ -n "$pg" ]] || die 'Existing postgres is not running.'
dbuser=$(docker exec "$pg" printenv POSTGRES_USER)
dbname=$(docker exec "$pg" printenv POSTGRES_DB)
[[ -n "$dbuser" && -n "$dbname" ]] || die 'Cannot identify existing database.'
sql(){ docker exec -i "$pg" psql -X -v ON_ERROR_STOP=1 -U "$dbuser" -d "$dbname" "$@"; }
verify_package(){ (cd "$release" && sha256sum -c SHA256SUMS >/dev/null); }
image_check(){
 local service ref expected cid actual current
 while IFS='|' read -r service ref expected; do
  cid=$(dc ps -aq "$service"); [[ -n "$cid" ]] || die "Missing existing service $service"
  actual=$(docker inspect --format '{{.Image}}' "$cid")
  current=$(docker inspect --format '{{.Config.Image}}' "$cid")
  if [[ "$service" == postgres || "$service" == minio || "$current" == "$ref" ]]; then
   [[ "$actual" == "$expected" ]] || die "Unexpected $service image identity. No infrastructure or reused release tag will be overwritten; inspect existing version first."
  fi
 done < "$release/image-identities.txt"
}
migration_check(){
 sql -Atc "SELECT version::text||'|'||encode(checksum,'hex')||'|'||success::text FROM _sqlx_migrations ORDER BY version" > "$release/reports/migrations-before.txt"
 while IFS='|' read -r v h ok; do
  [[ "$ok" == true || "$ok" == t ]] || die "Migration $v is dirty. No update performed."
  grep -Fxq "$v|$h" "$release/migration-allowlist.txt" || die "Unknown migration $v checksum. Preserve reports/migrations-before.txt; no checksum will be overwritten."
 done < "$release/reports/migrations-before.txt"
}
require_backup(){
 local b
 [[ -s "$release/reports/latest-backup.txt" ]] || die 'Backup first'
 b=$(cat "$release/reports/latest-backup.txt")
 [[ "$b" == "$target/backups/"* && -s "$b/backup.sha256" && -s "$b/database.dump" ]] || die 'Backup is missing or belongs to another installation.'
}
volume_for(){
 local service=$1 destination=$2 cid vol
 cid=$(dc ps -aq "$service"); [[ -n "$cid" ]] || die "Missing service $service"
 vol=$(docker inspect --format "{{range .Mounts}}{{if eq .Destination \"$destination\"}}{{if eq .Type \"volume\"}}{{.Name}}{{end}}{{end}}{{end}}" "$cid")
 [[ -n "$vol" && "$vol" != *$'\n'* ]] || die "Expected one named volume for $service:$destination; custom installation requires inspection."
 printf '%s' "$vol"
}
fingerprint(){
 local out=$1
 sql -Atc "SELECT format('SELECT %L, count(*), md5(coalesce(string_agg(j, chr(10) ORDER BY j), %L)) FROM (SELECT to_jsonb(t)::text AS j FROM %I t) s;',tablename,'',tablename) FROM pg_tables WHERE schemaname='public' AND tablename IN ('tbl_user','tbl_energy_bill','tbl_energy_attachment','tbl_energy_attachment_link','tbl_energy_station','tbl_energy_station_meter','tbl_energy_station_rent_rule','tbl_energy_contract','tbl_energy_landowner','tbl_energy_workflow_execution','mn_user_organization') ORDER BY tablename" > "$release/reports/fingerprint.sql"
 sql -At -f /dev/stdin < "$release/reports/fingerprint.sql" > "$out"
}
snapshot(){
 backup="$target/backups/$(date +%Y%m%d-%H%M%S)-${1}-r2-$$"
 mkdir -p "$backup"; chmod 700 "$backup"
 cp "$target/compose.yaml" "$target/.env" "$backup/"
 dc config --images | sort -u > "$backup/images.txt"
 # Record image IDs before stopping; no image pruning is performed.
 dc ps -aq | xargs docker inspect --format '{{.Name}} {{.Image}}' > "$backup/container-images.txt"
 local minvol ocrvol
 minvol=$(volume_for minio /data); ocrvol=$(volume_for ocr /data/jobs)
 printf '%s\n%s\n' "$minvol" "$ocrvol" > "$backup/volumes.txt"
 # Refuse unexpected mounts before stopping any writers.
 dc stop platform ocr minio
 trap 'echo "Stopped safely. Existing volumes retained. Backup directory: ${backup:-unknown}. Do not run down -v or reinstall." >&2' ERR
 fingerprint "$backup/data-fingerprint.txt"
 docker exec "$pg" pg_dump -U "$dbuser" -d "$dbname" -Fc -f /tmp/energy-update-r2.dump
 docker cp "$pg:/tmp/energy-update-r2.dump" "$backup/database.dump" >/dev/null
 docker exec "$pg" pg_restore -l /tmp/energy-update-r2.dump >/dev/null
 for pair in "minio:$minvol" "ocr:$ocrvol"; do
  local name=${pair%%:*} vol=${pair#*:}
  docker run --rm --pull never --network none --user root --mount "type=volume,source=$vol,target=/volume,readonly" -v "$backup:/backup" --entrypoint sh "$helper" -c "tar -czf /backup/$name-data.tar.gz -C /volume ."
 done
 mapfile -t oldimages < "$backup/images.txt"
 docker image save "${oldimages[@]}" | gzip -1 > "$backup/previous-images.tar.gz"
 (cd "$backup" && sha256sum database.dump minio-data.tar.gz ocr-data.tar.gz previous-images.tar.gz compose.yaml .env data-fingerprint.txt volumes.txt > backup.sha256)
 printf '%s\n' "$backup" > "$release/reports/latest-backup.txt"
 echo "BACKUP COMPLETE: $backup"
}
case "$action" in
 check)
  verify_package; dc ps; image_check; migration_check
  volume_for minio /data >/dev/null; volume_for ocr /data/jobs >/dev/null
  df -h "$target" "$release"
  echo 'CHECK PASSED. This updates existing services and keeps existing credentials/ports/volumes.'
  echo 'Before update: stop external mail/folder schedules and user writes. Reserve 15GB plus twice database/attachment size.';;
 orgs) sql -c 'SELECT id,name FROM tbl_organization ORDER BY id';;
 backup|update)
  verify_package; image_check; migration_check
  docker load -i "$release/images.tar.gz" > "$release/reports/images-loaded.txt"
  grep -Eq 'image: *local/energy-ops:' "$target/compose.yaml" || die 'Unsupported platform image syntax'
  grep -Eq 'image: *local/taipower-recognition:' "$target/compose.yaml" || die 'Unsupported OCR image syntax'
  snapshot pre-update
  if [[ "$action" == update ]]; then
   sed -E "s@(image: *)local/energy-ops:[^[:space:]]+@\1$platform_image@;s@(image: *)local/taipower-recognition:[^[:space:]]+@\1$ocr_image@" "$backup/compose.yaml" > "$target/compose.yaml"
  fi
  dc config -q; dc up -d --pull never --wait --wait-timeout 300
  fingerprint "$release/reports/data-after-update.txt"
  if ! diff -u "$backup/data-fingerprint.txt" "$release/reports/data-after-update.txt" > "$release/reports/data-diff.txt"; then
   echo 'ATTENTION: data differences recorded. Inspect reports/data-diff.txt before resuming user writes.'
  fi
  dc logs --no-color --tail 120 platform > "$release/reports/platform-after-update.log"
  trap - ERR
  echo "SERVICES HEALTHY. Backup: $backup. Verify login, old bills and attachment before data imports.";;
 verify)
  dc ps
  app=$(dc ps -q platform); [[ -n "$app" ]] || die 'Platform is not running'
  docker exec "$app" sh -c 'curl -fsS http://127.0.0.1:10950/health' >/dev/null
  fingerprint "$release/reports/data-current.txt"
  echo 'Health and data inventory collected. Manually verify login and an existing PDF.';;
 rollback)
  verify_package
  [[ -n "$selected_backup" && -f "$selected_backup/backup.sha256" ]] || die 'Specify a complete backup directory.'
  selected_backup=$(cd -- "$selected_backup" && pwd)
  # Docker Desktop may translate the same Windows directory into a bind-mount
  # alias. Verify the checksummed inventory's exact volume identities below instead
  # of trusting (or rejecting) a lexical directory prefix.
  (cd "$selected_backup" && sha256sum -c backup.sha256 >/dev/null)
  for service in minio ocr; do
   destination=/data; [[ "$service" != ocr ]] || destination=/data/jobs
   actual=$(volume_for "$service" "$destination")
   expected=$(sed -n "$([[ "$service" == minio ]] && echo 1 || echo 2)p" "$selected_backup/volumes.txt")
   [[ "$actual" == "$expected" ]] || die 'Backup belongs to different volumes; no data changed.'
  done
  docker load -i "$release/images.tar.gz" >/dev/null
  # Save the current state too: rollback never silently discards newer records.
  snapshot pre-rollback
  docker load -i "$selected_backup/previous-images.tar.gz" >/dev/null
  docker cp "$selected_backup/database.dump" "$pg:/tmp/energy-restore-r2.dump" >/dev/null
  docker exec "$pg" pg_restore -l /tmp/energy-restore-r2.dump >/dev/null
  docker exec "$pg" dropdb --force -U "$dbuser" "$dbname"
  docker exec "$pg" createdb -U "$dbuser" -O "$dbuser" "$dbname"
  docker exec "$pg" pg_restore --exit-on-error --no-owner -U "$dbuser" -d "$dbname" /tmp/energy-restore-r2.dump
  for service in minio ocr; do
   destination=/data; [[ "$service" != ocr ]] || destination=/data/jobs
   vol=$(volume_for "$service" "$destination")
   expected=$(sed -n "$([[ "$service" == minio ]] && echo 1 || echo 2)p" "$selected_backup/volumes.txt")
   [[ "$vol" == "$expected" ]] || die 'Volume identity differs from backup; stopped before changing files.'
   docker run --rm --pull never --network none --user root --mount "type=volume,source=$vol,target=/volume" -v "$selected_backup:/backup:ro" --entrypoint sh "$helper" -c "find /volume -mindepth 1 -maxdepth 1 -exec rm -rf -- {} + && tar -xzf /backup/$service-data.tar.gz -C /volume"
  done
  cp "$selected_backup/compose.yaml" "$selected_backup/.env" "$target/"
  fingerprint "$release/reports/data-after-restore.txt"
  diff -u "$selected_backup/data-fingerprint.txt" "$release/reports/data-after-restore.txt" > "$release/reports/restore-data-diff.txt"
  dc up -d --pull never --wait --wait-timeout 300
  trap - ERR
  echo "ROLLBACK VERIFIED. Newer pre-rollback state preserved at $backup";;
 master-plan|master-apply)
  [[ "$org" =~ ^[1-9][0-9]*$ ]] || die 'Specify organization ID'
  apply=false; [[ "$action" != master-apply ]] || apply=true
  [[ "$apply" == false ]] || require_backup
  docker exec "$pg" mkdir -p /tmp/energy-import-r2
  docker cp "$release/data/master/." "$pg:/tmp/energy-import-r2/" >/dev/null
  docker exec "$pg" psql -X -U "$dbuser" -d "$dbname" -v org_id="$org" -v apply="$apply" -f /tmp/energy-import-r2/import.sql | tee "$release/reports/$action.txt";;
 core-plan|core-apply)
  [[ "$org" =~ ^[1-9][0-9]*$ ]] || die 'Specify organization ID'
  [[ -f "$admin_env" ]] || die 'Admin credential file missing'
  [[ "$action" != core-apply ]] || require_backup
  app=$(dc ps -q platform); [[ -n "$app" ]] || die 'Platform not running'
  docker run --rm --pull never --network "container:$app" --user root -v "$release:/release" -v "$admin_env:/run/platform.env:ro" --entrypoint node "$helper" /release/tools/core-import.mjs "${action#core-}" "$org" /run/platform.env;;
 rules-plan|rules-apply|rules-recheck)
  [[ "$org" =~ ^[1-9][0-9]*$ ]] || die 'Specify organization ID'
  [[ -f "$admin_env" ]] || die 'Admin credential file missing'
  app=$(dc ps -q platform); [[ -n "$app" ]] || die 'Platform not running'
  flags=(--package /release/data/rules/all-rent-rules.json --out /release/reports/rules-plan.json)
  if [[ "$action" == rules-apply ]]; then
   require_backup
   flags=(--apply-plan /release/reports/rules-plan.json --out /release/reports/rules-applied.json)
  elif [[ "$action" == rules-recheck ]]; then flags=(--package /release/data/rules/all-rent-rules.json --out /release/reports/rules-recheck.json); fi
  docker run --rm --pull never --network "container:$app" --user root -v "$release:/release" -v "$admin_env:/run/platform.env:ro" --entrypoint node "$helper" /release/tools/data-import/import-rent-package.mjs --base http://127.0.0.1:10950 --org "$org" --env-file /run/platform.env "${flags[@]}";;
 *) die 'Unknown action';;
esac
