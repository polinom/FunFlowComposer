# Music sessions

Read [.agents/skills/funflow/SKILL.md](.agents/skills/funflow/SKILL.md) before generating, editing, reviewing, or delivering music. This checkout is a standalone local studio. Use the local CLI or funflow MCP. No hosted inference, credentials, telemetry integrations or automatic sharing. Use npm run setup on first use. Only download requested optional models. Keep user work in projects/ or the configured FUNFLOW_PROJECTS directory, outside Git. Never commit recordings, weights, credentials or rendered projects.

For every delivered project run finish, link the editable .odb, playable WAV and local player. Always offer both opening it in [openDAW Studio](https://opendaw.studio/) and uploading an owner-only [Community draft](https://opendaw.community/settings/publishing). Opening, uploading, and publishing are distinct actions. Respect explicit choices and never publish on upload consent alone.

For engineering changes run npm run build and npm test. Test Rust changes with npm run plugin. Keep build outputs untracked. Disclose untested runtime, audio and browser behavior.
