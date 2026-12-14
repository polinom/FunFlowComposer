# Studio and Community

Keep the working revision and assets local. Export a fresh bundle with finish. Inspect the archive for project.od, meta.json, and audio.wav and peaks.bin for each used sample. Review any missing-asset warning.

## Edit locally in the browser

After the user accepts, open [Studio](https://opendaw.studio/) in their browser. Protect unsaved work. Use the project import or open-file control to select the exported .odb, or drop it on Studio. Use a browser file chooser when available. Check the title, tracks, sounds, timing and playback. A Studio homepage link cannot grant access to a local file. Do not invent a project deep link. Give the exact bundle path if the user must select it. Changes made in Studio are separate from the local revision history. Export a new bundle from Studio to preserve them.

## Upload a draft only on explicit request

1. Review [connection](https://opendaw.community/manuals/connect-opendaw) and [upload instructions](https://opendaw.community/manuals/publish-a-track) for current controls. Ask the user to handle sign-in. In [Publishing settings](https://opendaw.community/settings/publishing) choose **Connect the openDAW studio**. Follow the connected Studio URL, currently [dev Studio](https://dev.opendaw.studio/), and verify the handle in its footer. Use that browser profile. Never read, copy or store access tokens.
2. Import the .odb in that connected Studio if needed. Check playback and project info. Confirm permission covers transmission of editable tracks, samples, and embedded assets to Community. For a WebCLAP addition verify the final Studio-exported bundle first.
3. Open **Project Info** (Shift+5 by default) → **Upload** → **Community**. Alternatively click the account name in the footer → **Publish this project**. Let Studio render and upload. Select **Open Draft** or visit [Drafts](https://opendaw.community/drafts). Verify owner, title and preview. Return the draft link and stop. A draft is a sharing step, not a synchronized backup.
4. Only if separately requested, review title, credits, description, artwork, sample and soundfont origins, AI disclosure, visibility and license with the user. Explain remix permissions versus Listen only. Have the user choose and confirm before **Publish track**. Check the resulting page and report the actual link and visibility. For updates consult [new versions](https://opendaw.community/manuals/publish-a-new-version). Do not create a duplicate release by default.
