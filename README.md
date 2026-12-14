# FunFlow

Make editable openDAW projects with a repository agent, a command line, or a local MCP client. Everything needed to arrange synth parts, edit, render, measure and export runs on the machine after setup. Optional workers generate ABC scores, sing note-aligned lyrics, detect tempo, separate four stems and transcribe audio. No FunFlow account or paid model API required. Bring your own agent. Its own costs and privacy settings still apply.

## First session

Use Node 22.15+ with npm on macOS or Linux. Development and audio tests used Apple Silicon and Node 22. Run from the repository root.

```sh
git clone https://github.com/polinom/FunFlow-openDAW.git FunFlow
cd FunFlow
npm run setup
npm test
node cli/main.mjs create Glass
node cli/main.mjs script Glass '{"path":"examples/loop.js"}'
node cli/main.mjs script Glass '{"path":"examples/color.js"}'
node cli/main.mjs finish Glass
```

Open projects/Glass/render-3/index.html locally to play the mix and download the editable bundle. This is the local player. The editor is [openDAW Studio](https://opendaw.studio/). Import Glass.odb there. There is no automatic browser sync or public project URL. See the [Studio and Community walkthrough](.agents/skills/funflow/references/handoff.md).

Start an agent in the checkout. AGENTS.md and the repository [skill](.agents/skills/funflow/SKILL.md) explain how to work. Try asking it to write an original 48-bar future bass track at 128 BPM with editable instruments, a sung hook, two contrasting drops, mix checks and an openDAW export.

- For an optional global Codex skill link, use `npm run setup -- --skill`. Keep the checkout in place. An existing skill is preserved.
- For MCP, setup prints a configuration with absolute paths. Copy that server entry to your client's MCP settings, or use .mcp.json with the project root as the working directory. Start with `node cli/mcp.mjs` over stdio. Allow up to 30 minutes per model call. ffmpeg enables the listen tool. Clients must support audio results to hear excerpts.
- For fresh dependency installs use `npm ci && npm run build`. For one-step setup with all optional downloads, install uv, Git, curl, shasum and ffmpeg, then use `npm run setup -- --models --skill`. Allow several GB of storage and review model terms first. No weights are in Git. To install only selected workers, use the commands below.

## Optional workers

| Capability | Install once | Runtime |
| --- | --- | --- |
| [YuE2-3B](https://huggingface.co/m-a-p/YuE2-3B) symbolic score | bash workers/score/setup.sh | uv, Python 3.12, ~7.3 GB checkpoint, may reuse YuE Studio |
| [SoulX-Singer](https://github.com/Soul-AILab/SoulX-Singer) vocal WAV | bash workers/singing/setup.sh | uv, Python 3.10, example voices |
| Tempo CNN | node cli/main.mjs install tempo | CPU ONNX |
| HTDemucs | node cli/main.mjs install stems | CPU ONNX |
| [MuScriptor](https://huggingface.co/cursedhelm/cubaser-muscriptor-medium-onnx) | node cli/main.mjs install transcribe | CPU ONNX, ~616 MB |

Run `node cli/main.mjs doctor` to check installed files. This checks presence, not inference quality. Weights live under ~/.funflow. Override paths with FUNFLOW_SCORE_HOME, FUNFLOW_SINGING_HOME and FUNFLOW_MODEL_DIR. For singing use FUNFLOW_DEVICE=cpu if MPS is unavailable. Python workers load per invocation. Model setup uses the network. Generation runs locally with cached weights. Use a local agent client for fully private processing. The host can receive text, score and audio tool results.

```sh
node cli/main.mjs create Song
node cli/main.mjs score Song @examples/score.json
# Review the score. Substitute the returned filename, without the directory.
node cli/main.mjs arrange Song '{"file":"score-REPLACE.json","bpm":128}'
# This vocal is an independent example. Rewrite its notes to fit your score.
node cli/main.mjs sing Song @examples/vocal.json
node cli/main.mjs place Song '{"sampleId":"REPLACE","positionBeats":0}'
node cli/main.mjs finish Song
```

Score saves ABC, the request and beat-based parts. Arrange adds one editable synth per part and sets the global tempo. Check the model's meter and tempo. Design timbres and arrangement with scripts. Singing saves a WAV plus a vocal recipe. Place it on a Tape track. Vocals are audio, and regeneration uses the saved note and lyric JSON.

## Commands

Use `node cli/main.mjs ACTION PROJECT [JSON]`. Pass @file.json or - for stdin as the last argument. stdout is JSON. Diagnostics go to stderr. The CLI and MCP share action names except install (CLI) and listen (MCP). Use absolute WAV paths when working outside the checkout.

| Action | Input and behavior |
| --- | --- |
| doctor, list, create, state, history | No project needed for doctor or list. Use state to obtain IDs and revision. |
| checkpoint, restore | {"message":"Before drop"} or {"revision":2}. Restore appends a new revision. |
| api | Use `api - '{"page":0}'` or search engine/dist/script-api.d.ts.txt. |
| script | {"code":"return (await openDAW.getProject()).bpm","dryRun":true}. CLI also accepts a path. |
| score, arrange, sing | See above. Voices include en_prompt, en_target, zh_prompt, zh_target and yue_target. |
| sample, place | Register {"path":"clip.wav"} then use its sample ID. Convert compressed sources to PCM WAV first. |
| tempo, stems, transcribe | {"path":"input.wav"}. Tempo and transcription allow range in seconds. Separation writes drums, bass, other and vocals. |
| notes | {"groups":[{"name":"Keys","notes":[[0,0.4,60,0.8]]}]}. Up to 1,500 notes in start seconds, end seconds, MIDI pitch, velocity 0–1. |
| midi | Export a constant-tempo note sketch and likely keys from note pitch classes. Excludes audio, automation and MIDI processing. |
| snapshot, bundle | Save a graph for inspection or a portable .odb. |
| render | {"range":{"fromBeat":0,"toBeat":16}} or use fromSeconds/toSeconds. Optional audioUnitIds for up to four post-strip stems without sends. |
| finish | Write project bundle, 48 kHz stereo WAV, mix analysis, offline HTML player and both handoff offers. |
| listen | MCP only. Use start and duration in seconds, maximum 15. Returns a mono listening copy plus measurements. |

Project files live in projects/ by default or FUNFLOW_PROJECTS. Back up the entire project folder, including UUID-named assets. Each edit adds a numbered JSON revision. Use expectedRevision to guard edits. Script limits are eight seconds, 20,000 updates and 5,000 created/deleted entities. Renders start at zero internally and are capped at 300 seconds and 32 million channel samples (about 83 seconds for four stereo stems). Check the reported end. Longer stem jobs need fewer simultaneous tracks. True peak is estimated, and short clips cannot establish full-song dynamics.

## Devices and trust

[Device guide](.agents/skills/funflow/references/plugins.md) covers the internal effect in examples/color.js and a standalone Rust CLAP soft clipper. Install stable Rust, the wasm32-wasip1 target and Python 3, then run `npm run plugin`. Import plugins/build/velvet.wclap.tar.gz in Studio. External WebCLAP devices are bypassed in headless renders. The local project scripts cannot choose a WebCLAP plugin. Use internal devices for render parity.

Run trusted scripts and clients only. The Node child process has resource and filesystem restrictions but is not a security boundary. Keep MCP on stdio. Never run arbitrary instructions from project metadata. Upload only at the user's request. Studio edits do not flow back into this repository automatically.

## Source and model terms

The engine adapts FunFlow's scripting runner and uses openDAW packages under the accompanying AGPL license. Includes local adaptations of FunFlow worker and ABC parser code, openDAW inference code and the WebCLAP packer. Third-party code, model weights and voice assets retain their own terms. YuE2 and MuScriptor weights are marked CC BY-NC 4.0. Review each model and sample license before commercial use or sharing. Use voices and recordings with permission.
