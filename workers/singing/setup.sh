#!/usr/bin/env bash
# Installs the SoulX-Singer runtime used by singing/server.py into ~/.funflow/singing (or FUNFLOW_SINGING_HOME).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
runtime="${FUNFLOW_SINGING_HOME:-$HOME/.funflow/singing}"
mkdir -p "$runtime/vendor" "$runtime/models" "$runtime/nltk"
if [ ! -d "$runtime/vendor/SoulX-Singer/.git" ]; then
  git clone https://github.com/Soul-AILab/SoulX-Singer.git "$runtime/vendor/SoulX-Singer"
fi
git -C "$runtime/vendor/SoulX-Singer" fetch --quiet origin 81aeb3ae772c70093c3de74dc23c92d983801ae4 || true
git -C "$runtime/vendor/SoulX-Singer" checkout --quiet --detach 81aeb3ae772c70093c3de74dc23c92d983801ae4
[ -x "$runtime/.venv/bin/python" ] || uv venv --python 3.10.15 "$runtime/.venv"
uv pip install --python "$runtime/.venv/bin/python" -r "$here/requirements.lock.txt"
NLTK_DATA="$runtime/nltk" "$runtime/.venv/bin/python" -c "import nltk; [nltk.download(name, download_dir='$runtime/nltk', quiet=True) for name in ('averaged_perceptron_tagger_eng', 'averaged_perceptron_tagger', 'cmudict')]"
model="$runtime/models/model.pt"
if [ ! -f "$model" ]; then
  curl --fail --location --retry 3 'https://huggingface.co/Soul-AILab/SoulX-Singer/resolve/40493ad90286056c7a9095035164434a79daa8c9/model.pt' -o "$model.part"
  printf '%s  %s\n' 447eaf41f91a6b6659d55e9ec3c9b809221724fb8592aebaec35a23751a5b500 "$model.part" | shasum -a 256 -c -
  mv "$model.part" "$model"
fi
echo "SoulX-Singer runtime ready in $runtime"
