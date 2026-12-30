#!/usr/bin/env bash
# Fetch the pinned OSS repositories used by the v2.2.0 geometry benchmark.
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CACHE="${NAKSA_OSS_CACHE:-${HERE}/.oss_cache}"
mkdir -p "${CACHE}"
node -e '
const r=require(process.argv[1]);const seen=new Set();
for(const [id,v] of Object.entries(r)){if(v.checkout)continue;const k=v.url+"@"+v.sha;if(seen.has(k))continue;seen.add(k);console.log([id,v.url,v.sha].join(" "));}
' "${HERE}/repos.json" | while read -r id url sha; do
  dir="${CACHE}/${id}"
  if [ ! -d "${dir}/.git" ]; then
    git init -q "${dir}"; git -C "${dir}" remote add origin "${url}"
  fi
  git -C "${dir}" fetch -q --depth 1 origin "${sha}"
  git -C "${dir}" checkout -q --force "${sha}"
  echo "${id} -> $(git -C "${dir}" rev-parse HEAD)"
done
