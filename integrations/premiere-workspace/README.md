# Studio OS Workspace for Adobe Premiere Pro

Developer preview 0.2.0 | Premiere Pro 25.6+ | Studio OS source: `trdmsc-pixel/newbhakty`.

This is a native Premiere UXP panel, not a ChatGPT plugin. The panel loads a dedicated app entry that mounts the **existing** Workspace at `/studio-os/workspace?premiere=1`. It does not load or execute raw code from GitHub. The site's normal GitHub build and deploy pipeline remains the source of truth.

## Contents

- `plugin/`: UXP panel manifest, UI, native media tray and bridge.
- `studio-os.patch`: changes to the existing Studio OS React app; no API, database, provider, billing or authentication configuration changes.
- `tests/`: native-protocol and simulated Premiere-host tests.

## Preview and install

1. Apply `git apply --check studio-os.patch` and then `git apply studio-os.patch` to a development branch of NewBhakty. Use the existing Studio OS testing configuration to build and serve the branch. No live deploy is included.
2. In a *copy* of the UXP package, change the `base` in `plugin/panel.js` and the webview permitted domain in `plugin/manifest.json` to the approved HTTPS preview origin. Keep the plugin ID the same. The patched web app must run on the same origin as its existing authenticated media API. If the preview requires platform sign-in beyond the normal Studio OS login, handle that through your existing approved preview-access setup; don't embed secrets in the panel.
3. In Adobe UXP Developer Tool, turn on developer mode per Adobe's instructions, choose Add Plugin, and select `plugin/manifest.json`. Load the panel into the running Premiere instance; open it under **Window → UXP Plugins**. For a signed or distributed package, use the Adobe packaging workflow rather than renaming this ZIP.
4. Open a duplicate of an actual Premiere project. Sign in to Studio OS in the panel. Select its Studio OS Workspace, click **Link selected workspace**, and choose the project’s permanent `Generations` folder. The binding is stored locally per saved Premiere project path. A Save As creates a separate binding. Changing the media folder does not move existing files.
5. Start with the already generated COM4-P1 result rather than spending credits. On its result card, click **Prepare for timeline**. Once it appears in the native tray, drag it directly to a chosen track at the desired time. Dropping in the Project bin also works per Adobe's drag payload contract. **Add local clip** allows a local-only smoke test even before the web patch is deployed. Generation, approval and credits are handled by the existing Workspace.
6. Auto-prepare can be toggled in the native bar. It applies to a new result observed in the open gallery, not old renders or jobs finishing with the panel closed. Historical or concurrently completed results that aren't added automatically can use the manual action. A native drag may carry source audio; choose target tracks accordingly.

## Acceptance checks before release

- Workspace only: no shell/sidebar, other Studio OS top-level screens or client portal.
- Workspace login and project mapping persist in a reopened panel, subject to Premiere's embedded webview session behavior.
- COM4-P1 lands in the intended Premiere track at the drop point; close and reopen the project and confirm the media is online.
- Switching Premiere projects during a transfer does not attach a clip to the new project.
- After those checks, test one explicitly approved generation through Workspace and verify job status, download, drag, and existing credit confirmation.

Verified locally: five Node tests and syntax transformation of changed TSX files. Full-repository lint has unrelated existing diagnostics. Native Adobe host/sign-in, deployed bridge, and actual drop remain unverified. Tested transfer scope is MP4/MOV/PNG/JPEG up to 256 MB; use the local-file action for larger or unsupported downloads. No automatic overwrite, replace, ripple edit, render, payment or deployment is performed by the native bridge.
