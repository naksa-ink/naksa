#!/usr/bin/env bash
set -euo pipefail

echo "[Entrypoint] Starting Naksa Paper 2 Phase 4 Cloud Benchmark Container..."
echo "[Entrypoint] Args: $*"
nvidia-smi || echo "[Entrypoint] No NVIDIA GPU attached (CPU Vertex Cloud Runner mode)."

# Start local Ollama daemon in background if any requested model uses Ollama
if [[ "$*" == *"muse-glimmer"* ]] || [[ "$*" == *"gemma4"* ]] || [[ "$*" == *"qwen3.5"* ]]; then
  echo "[Entrypoint] Starting Ollama CUDA server..."
  ollama serve >/tmp/ollama.log 2>&1 &
  OLLAMA_PID=$!
  for i in $(seq 1 30); do
    if curl -sf http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
      echo "[Entrypoint] Ollama server ready."
      break
    fi
    sleep 1
  done
fi

cd /app
node /app/benchmarks/paper2/phase4/run_phase4_cloud_suite.mjs "$@"

if [[ -n "${OLLAMA_PID:-}" ]]; then
  kill "${OLLAMA_PID}" 2>/dev/null || true
fi
echo "[Entrypoint] Benchmark process exited cleanly."
