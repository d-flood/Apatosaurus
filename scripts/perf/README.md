# Performance benchmarks

Drives the production build through import, project pages, Setup, Alignment, the editorial phases
and the editor with IGNTP Romans witnesses, logging worker requests over 200 ms. Run one benchmark
at a time on a quiet machine; parallel load skews timings badly.

## Compare two worktrees

Use the same benchmark harness and Chromium installation against independently built production
apps. Each run uses a fresh Chromium profile and its own preview port, sequentially.

```sh
git fetch origin
git worktree add --detach ../Apatosaurus-origin origin/main
git -C ../Apatosaurus-origin submodule update --init -- collatex
pnpm --dir ../Apatosaurus-origin install --frozen-lockfile
pnpm install --frozen-lockfile
pnpm --dir app exec playwright install chromium
pnpm exec node scripts/perf/worktrees.mjs ../Apatosaurus-origin . 13
```

Pass the baseline worktree first and candidate second. The witness count defaults to 100; 13 is
a smaller full-workflow test including witness 2006. Both worktrees need installed dependencies and
the CollateX submodule. Uncommitted changes in either worktree are included in its build.

Each invocation creates a unique directory under `scripts/perf/out/worktrees-*` containing
`comparison.md`, `metadata.json` (commits and worktree status), and each run's build, server and
benchmark logs, raw results, and isolated browser profile. Negative visible Δ means faster on the
candidate. Failed runs retain their logs and stop the comparison; mismatched witness fixtures are
rejected. Repeat runs in both orders when investigating small changes.

### Page load and readiness

The full workflow also measures document navigations: first dashboard visit (fresh browser
profile, onboarding skipped), returning dashboard visit after import (cached assets, persisted
workspace), direct entry into the populated transcription list, and the collation list before and
after creating one collation. It also times three client-side switches from transcriptions to
collations with the existing app session. To run just these measurements and their fixture setup:

```sh
pnpm exec node scripts/perf/worktrees.mjs ../Apatosaurus-origin . 13 --page-load-only
```

`pageLoads[]` records all milestones in milliseconds from the browser's navigation start:

- `domContentLoadedMs` / `loadMs`: browser document events.
- `firstContentfulPaintMs`: first visible content, possibly a loading spinner.
- `shellMountedMs`: primary navigation inserted into the DOM by the client app.
- `readyMs`: expected first-project action, recent documents, or all imported transcription rows
  rendered, confirmed across two animation frames. This includes mounting and local database
  startup/queries, not background service-worker cache warming.

The app is client-rendered; the shell and workspace milestones distinguish mounting from actual
readiness. The report compares each milestone separately; the page-load steps use `readyMs` as
their visible time, and the report shows the DB worker startup duration separately. For the
collations list, it also reports the number of status requests, their
maximum round-trip time (`listMaxRequestMs`, including queue wait), and their summed exclusive
worker time (`listWorkerMs`). Client-side navigation measures from the click to the rendered row,
without a new document or DB worker.

## Run individually

```sh
cd app && pnpm run build && cd ../scripts/perf
./serve.sh 4480 node bench.mjs base100 100      # out/base100/results.json and a fresh profile
./serve.sh 4481 node bench.mjs after100 100
node compare.mjs out/base100/results.json out/after100/results.json
./serve.sh 4480 node rebuild.mjs out/base100/profile   # times an index rebuild after a schema bump
```

OPFS is per origin, so `rebuild.mjs` must use the port that created the profile. Copy the profile
first if you want to keep it.

## Results fields

- `results[].workerMs`: summed queue-exclusive DB worker time in the step, `reply − max(receipt, previous
  reply)`, valid because the worker runs queued requests one at a time. `ms` on each request still
  includes queue wait.
- `requests[]`: every worker request with its step (`phase`), `ms` and `exclusiveMs`. Methods in
  `unqueuedMethods` (`app/src/lib/db/api.ts`) bypass the queue, so their `exclusiveMs` is `null` and
  they are listed separately; their own `exclusive()` sections can inflate a queued request's time.
- `results[].writes` / `writeCount`: project-file writes per step by path, from patched
  `createSyncAccessHandle` and `createWritable` in workers and the page; SQLite index files are excluded.
- `storage.afterImport` / `storage.end`: OPFS bytes in total, in the SQLite index and in project files.

## What scholars feel

After the steps above, the run types in witness 2006, takes collation actions, opens a new tab and
moves the project into a fake Google Drive project location (`app/e2e/fake-google-sign-in.ts`,
loaded through `tsx`'s `tsImport`, so plain `node bench.mjs` still works).

- **Keystroke time** is Event Timing: the summed `processingEnd − processingStart` of every event a
  key dispatches (keydown, keypress, beforeinput, input, keyup), keys paced 100 ms apart so each has
  its own frame. It covers handlers, ProseMirror's DOM-change flush and Svelte effects, not
  rendering. Event Timing reports only events of 16 ms or more, so a key below that counts as 0.
- `typing[]`: `keyMs` for 20 keys at a line on the first, middle and last page of 2006, with p50 and
  p95. Each burst's autosave is the step `typing: autosave (<position>)`.
- `typePauseType[]`: three cycles of 20 keys and a 1.5 s pause at the middle page. `longestTaskMs`
  and `totalBlockingMs` come from Long Tasks (0 means no task reached 50 ms); `saveWorkerMs` is the
  exclusive time of the saves requested in the cycle; `saveToSavedMs` runs from the save request to
  "Unsaved local edits" disappearing, `null` when typing resumed before the save settled;
  `requestsAfterSave` lists the DB requests made until the next save or idle.
- Collation action steps (`readings: …`, `alignment: …`) add `settledFrameMs`: from the click or
  select change to two animation frames after the UI shows the change.
- `cold start: new tab → transcriptions` adds `init`, the DB worker's timed init steps, `quick_check`
  included, since a new tab verifies the index once per session.
- `sync: idle 60 s` adds `longestBackgroundSectionMs` and `totalBackgroundMs`;
  `sync: transcriptions page during sync` adds `waitBehindBackgroundMs`, the time its requests
  waited while a background section held the queue.
- `queue[]`: every DB queue section from the worker's `db-queue` User Timing measures, with
  `enqueuedAt`, `startedAt`, `endedAt` in epoch ms and `priority` (`user` or `background`). A queued
  request's label is its method; an unqueued method's `exclusive()` section is `<method>/section`.
  Results without `priority` count `/section` labels as background.
