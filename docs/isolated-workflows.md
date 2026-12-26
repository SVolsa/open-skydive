# Isolated workflows

Open the desktop app and enter the practice canvas. On Windows and macOS choose **Isolated practice**. On Linux x64 choose **Isolated desktop**. Linux hides this entry when the required tools are missing. The preview uses two bundled sample windows. It does not open installed applications or save to a real calendar or purchasing system.

## Try a run

1. Windows and macOS use the bundled Electron runtime without Xvfb or Docker. Linux requires a non-root desktop session. The tested host is Debian 13 with unprivileged user namespaces, a merged /usr, Bubblewrap, Xvfb, xauth and the normal Electron system libraries. Install the Debian packages `bubblewrap xvfb xauth` if needed. Do not disable the Chromium sandbox.
2. Launch the desktop app, or run `npm ci` and `npm start` in a trusted checkout.
3. Leave **Local** selected for an offline run. Choose **Workshop agenda** and edit the title and time. Optional dictation uses a local speech pack and the host microphone. Review the title before starting. Preparing the pack and listening have separate time limits.
4. Review the highlighted control and proposed input. A click costs one action. Filling a field costs two. Saving always needs its own approval. The agenda needs four actions. Set a limit of three to stop before Save.
5. Try **Compare quotes** with eight kits and a limit of seven. The expected choice is Cedar at 387 including shipping, delivered in two days. The receipt appears only after the worker verifies a single submission and the expected contents.
6. **Stop** or Escape cancels a pending review. If the worker disappears after Save is approved, the result can be unknown. The app never retries a save automatically. A new run starts with empty forms.

## Boundaries

**Windows and macOS.** The app opens two invisible, non-focusable Electron windows with sandboxed renderers and a fresh in-memory session. No preload bridge is installed. Only the two bundled HTML documents and their one script are allowed to load. The session denies permissions and downloads. All input and screenshots target those pages. The windows close and session storage is cleared on completion or cancellation. The app still runs on the host. This mode provides page isolation only and cannot run other software or isolate an operating system.

**Linux x64.** Each run starts a separate X server in a Bubblewrap child with private mount, network and PID namespaces. It has temporary storage, read-only access to system runtime directories, selected Electron files, worker code and the bundled fixtures. Input goes to the sample window's web contents. There is no fallback to the host desktop. This experiment only handles the included trusted pages. Do not use it to execute untrusted code. The host app, its normal features, local speech recognition and optional Codex CLI remain outside this child.

The optional Codex planner uses the app's configured account and model. Selecting it sends the goal, previous actions and sample previews, including the title, through the host CLI and consumes quota. The controller checks each proposed action against the expected control and value before asking for approval. Invalid proposals and model failures stop the run. The run deadline is three minutes including reviews.

## Checks

From the repository root with dependencies installed, run `npm run test:isolated` on Windows and macOS. It checks that the sample windows remain offscreen without a host bridge, verifies teardown after closing a window mid-review, and checks that another run gets fresh storage.

On Linux run the following checks as a non-root user. The last command exercises the same offscreen implementation as Windows and macOS on a development checkout. It cannot select a different backend in a packaged Linux build.

```sh
node --test tests/isolated.test.mjs tests/stage-app.test.mjs
xvfb-run -a -s "-screen 0 1440x900x24 -nolisten tcp" node tools/check-isolated.mjs
SKYDIVE_TEST_OFFSCREEN=1 xvfb-run -a -s "-screen 0 1440x900x24 -nolisten tcp" npm run test:isolated
```

This check verifies both receipts, checks an insufficient budget and tries stale approvals after stopping. Set `SKYDIVE_TEST_EXECUTABLE` to an absolute executable path to test an installed build. Set `SKYDIVE_TEST_ZH=1` for Chinese, `SKYDIVE_SCREENSHOTS` for a screenshot directory and both `SKYDIVE_ASR_DIR` and `SKYDIVE_TEST_WAV` for a local speech pack and short speech sample with trailing silence. These checks use local planning. Model responses are stubbed in unit tests.
