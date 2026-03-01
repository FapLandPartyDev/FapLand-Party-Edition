# Inspect, cut and repair media with AI

Start with synthetic video and script. Frames, plots, paths and metadata can leave computer through client. Approve only needed calls.

## Propose cuts
> Inspect demo source duration and raw script. Propose four normal segments. Check frames around each boundary. Return start, end, BPM and difficulty. No writes.

1. For website media, cache first with `fland_db_ensureWebsiteVideoCachedForConverter`.
2. `fland_converter_inspectFrames` returns duration, dimensions and JPEGs. Use `videoUri` and `timestampsMs`, or range plus `frameCount`. Max 16 per call.
3. `fland_converter_inspectFunscript` takes `funscriptUri`. Use `normalized: false` for raw actions. Follow `nextOffset` with same range. `includePlot: false` skips PNG.
4. `fland_converter_autoDetect` uses full duration. Choose `standard`, `adaptive` or `targetCount`.

```json
{
  "funscriptUri": "/example/Summit.funscript",
  "durationMs": 360000,
  "mode": "targetCount",
  "targetCount": 4,
  "pauseGapMs": 900,
  "minRoundMs": 60000,
  "autoTrimRounds": true,
  "trimAllowanceMs": 1000
}
```

![Review one boundary · source milliseconds — 89800 · Before, 90000 · Proposed split, 90200 · After](images/ai-media-1.svg)

Closest count may differ. Detection leaves editor unchanged. Review proposal. Approve `fland_converter_saveSegments` only after checking names, trims, internal cuts, types and source URIs. Inspect resulting hero.

## Repair one entry
> Find demo round Lake. Stop if multiple hits. Set difficulty to 2 only. Read back title, difficulty and tag count. Do not replace media.

`fland_round_edit` preserves omitted fields. Example `{"id":"DEMO_ID","difficulty":2}`. Raw `fland_db_updateRound` uses replacement semantics.

![Difficulty · 4 → 2. Round name · Lake → Lake. Tag count · 3 → 3](images/partial.svg)

For media swap use `fland_db_replaceRoundMedia` with `roundId` and `videoUri` or `funscriptUri`. Specify `resourceId` if needed. Copies replacements into durable storage. Keeps IDs and trims. Shorter video can fail trim check. `resetTrim: true` clears boundaries. Null script detaches. Keep previous URIs locally for rollback.

## Find external attachments
Use integrated EroScripts login. Check `fland_eroscripts_getLoginStatus`, then `fland_eroscripts_search` and `fland_eroscripts_listTopicMedia`. Never paste cookies.

Select candidate. `fland_eroscripts_startDownload` takes kind, topicId, postId, URL and filename for scripts. Poll `fland_eroscripts_getDownload` with jobId. Check completed URI or failure. `fland_eroscripts_listDownloads` shows recent jobs. External hosts need separate access.

![Download example · one approved script — Running · Keep job ID, Completed · Inspect URI, Replace · Check preview](images/ai-media-2.svg)

More tasks — [tool reference](tools.md).
