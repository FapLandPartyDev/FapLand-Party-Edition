# Create and verify playlists with AI

Use [isolated demo library](setup.md). Replace names with fictional test entries. Keep write approval on. Even read tools can return private metadata to model.

## 1. Plan without writes
> Read playlist schema and installed demo rounds. Use only playable Normal entries named Dawn, Lake, Ridge, Peak. Check ratings and duplicates. Propose five spaces with checkpoint at 3. Show positions and missing matches only. No writes, screenshots, playback or downloads.

![Dawn and Lake come before checkpoint 3. Ridge and Peak follow it.](images/ai-playlist-1.svg)

Stop if duplicate names, missing media or wrong type. Resolve in [library](library.md). Recheck list before creating.

## 2. Create new copy
> Create new linear playlist Summit AI only if name unused. Read returned config. Keep unrelated defaults. Set five fields, safe point 3, concrete order Dawn, Lake, Ridge, Peak. Use installed portable references. Clear other normal assignments and source mode on new copy. Disable shuffle. Set both rolls to 1, start delay 0, save mode checkpoint. Save new copy only. Read back config. Do not start game.

The client usually calls `fland_playlist_list`, `fland_playlist_create`, `fland_playlist_getById`, `fland_playlist_update`, then `fland_playlist_getById` again. **Update replaces complete config.** Never submit fragment below alone.

```json
{
  "mode": "linear",
  "totalIndices": 5,
  "safePointIndices": [3],
  "normalRoundRefsByIndex": {},
  "normalRoundOrder": [
    {"name":"Dawn"}, {"name":"Lake"}, {"name":"Ridge"}, {"name":"Peak"}
  ],
  "shuffleDifficultyBandRoundsOnRun": false
}
```

Board fragment shows shape. Preserve real matching details from demo records. Check **Single Player › Map preview**. Verify checkpoint and four round tiles. [Play test](first.md).

![Check the saved copy against this Session example. Count 5, safe point 3.](images/session.png)

## 3. Reorder safely
> Read Summit AI. Swap first two queue entries only if current order still matches plan. Preserve checkpoint and all other settings. Report before and after.

`fland_playlist_reorder` accepts full zero-based permutation. Substitute returned ID.

```json
{"playlistId":"DEMO_ID","pool":"normalRoundOrder","order":[1,0,2,3]}
```

![Lake now plays before Dawn. The checkpoint stays at 3.](images/ai-playlist-2.svg)

Missing, repeated or out-of-range index fails. Pinned board assignments stay put. Use `cumRoundRefs` for finale list. Reordering candidates does not force final choice.

## 4. Try sources
> Duplicate Summit AI as Summit Draw. Change copy only. Use rated Summit hero as source. Keep fields 1–2 at D1–2 and 4–5 at D3–4. Keep checkpoint 3. Check every stage has matches. Show source membership and ranges. Stop before saving if any stage empty.

Check `heroSources`, `difficultySections` and empty `normalRoundOrder`. Open **Sources › Preview draw** twice. Compare eligible clips across both draws.

Before saving, check the copy. `fland_playlist_duplicate` takes original playlistId. Rename returned copy with `fland_playlist_update`. Keep source clips in `heroSources[].roundRefs`. Set `specific` false for whole hero. Compare with [complete example](examples/mix.fplay).

![Preview draw to check which clips landed in each stage.](images/draw.png)

## 5. Export
> Export Summit AI only as .fplay to approved empty demo folder. No media or shared sources. Report success and unresolved count. Do not overwrite any file.

Use `fland_playlist_exportToFile` with `playlistId` and `filePath`. Reimport using `fland_playlist_importFromFile` in test profile. Check [privacy list](share.md) before sharing.

![Export Summit AI.fplay to an empty folder. Import it again and check all four matches.](images/ai-export.svg)
