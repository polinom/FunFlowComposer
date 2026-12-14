#!/usr/bin/env bash
# Installs the YuE2 score runtime used by score/server.py into ~/.funflow/score (or FUNFLOW_SCORE_HOME):
# a Python 3.12 venv with the pinned yue2_infer wheel and the YuE2-3B checkpoint (7.3 GB; the VAE is not needed).
# An existing YuE Studio download of the same checkpoint is linked instead of downloaded again.
# YuE2 code and weights are CC BY-NC 4.0 (non-commercial use only).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
runtime="${FUNFLOW_SCORE_HOME:-$HOME/.funflow/score}"
revision=c044757a011169583f363168348ae380946efff8
weights_sha=1d55c42c1a9875c34f5d736e15078449992b044e807ce2a138e6cf289a1e59e9
wheel=yue2_infer-0.1.6-py3-none-any.whl
wheel_sha=129a015327a2eca530760ffd2163ccb8cb65f7e601715de1d9626a40c568e2e2
files=(config.json generation_config.json model.safetensors qwen.tiktoken weights_manifest.json yue2_generation_config.json LICENSE)
mkdir -p "$runtime/vendor" "$runtime/models/YuE2-3B"
if [ ! -f "$runtime/vendor/$wheel" ]; then
  curl --fail --location --retry 3 "https://github.com/multimodal-art-projection/YuE/releases/download/yue2-v0.1.6/$wheel" -o "$runtime/vendor/$wheel.part"
  printf '%s  %s\n' "$wheel_sha" "$runtime/vendor/$wheel.part" | shasum -a 256 -c -
  mv "$runtime/vendor/$wheel.part" "$runtime/vendor/$wheel"
fi
[ -x "$runtime/.venv/bin/python" ] || uv venv --python 3.12 "$runtime/.venv"
uv pip install --python "$runtime/.venv/bin/python" -r "$here/requirements.lock.txt"
uv pip install --python "$runtime/.venv/bin/python" --no-deps "$runtime/vendor/$wheel"
model="$runtime/models/YuE2-3B"
studio="${YUE_STUDIO_HF_HOME:-$HOME/Library/Application Support/YuE Studio/models}/hub/models--m-a-p--YuE2-3B/snapshots/$revision"
if [ ! -e "$model/model.safetensors" ] && [ -f "$studio/model.safetensors" ]; then
  echo "Linking the YuE2-3B checkpoint from YuE Studio ($studio)"
  for file in "${files[@]}"; do ln -sf "$(cd "$studio" && realpath "$file")" "$model/$file"; done
fi
if [ ! -e "$model/model.safetensors" ]; then
  for file in "${files[@]}"; do
    curl --fail --location --retry 3 "https://huggingface.co/m-a-p/YuE2-3B/resolve/$revision/$file" -o "$model/$file.part"
    mv "$model/$file.part" "$model/$file"
  done
fi
printf '%s  %s\n' "$weights_sha" "$model/model.safetensors" | shasum -a 256 -c -
echo "YuE2 score runtime ready in $runtime"
