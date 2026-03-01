# Edit maps and visible controls with AI

## Choose target
- New graph — `fland_map_create` with name, optional description and board matching `fland://schemas/graph`.
- Closed playlist — read by ID. Duplicate. Replace full config on copy. Backend draft storage uses `fland_playlist_saveEditorDraft`.
- Open editor — work on live draft. Backend update leaves unsaved editor state separate.

![Example · change one selected tile — Inspect · Revision 12, Patch · Rename tile, Inspect again · Check validation, Save draft · Keep unpublished](images/ai-map-1.svg)

## Patch selected tile
1. Open existing playlist in **Map Editor**. Select target.
2. Ask client to call `fland_map_editor` with `{"operation":"inspect"}`. Check selection IDs, nodes, viewport, revision, errors and undo state.
3. Match selected ID to array index. Example uses second node and revision 12. Substitute current values.

```json
{
  "operation": "patch",
  "expectedRevision": "12",
  "patches": [
    {"op":"set","path":["nodes",1,"name"],"value":"Rest stop"}
  ]
}
```

> Rename selected tile only. Keep links, coordinates and actions. Inspect again. Show validation changes. Save draft only. Do not publish.

Batch counts as one Undo. `set` at array length appends. `remove` splices array or deletes field. Parent must exist. For shape read `fland://schemas/live-map`. Selection, camera or content changed? Inspect again. Never reuse stale revision.

Use latest revision for `undo`, `redo`, `saveDraft` or `publish`. Publish validates playable config. Fix errors first. Test each [branch](maps.md).

![Rename second node to Rest stop. Keep ID and coordinates unchanged.](images/patch.svg)

## Drive visible controls
Prefer `fland_ui` inspect, then navigate, click, set, key or media by returned control ID. Inspect again after navigation.

Canvas needs image-capable client. **Screenshots include visible media and dialogs.** Use only isolated demo windows. `fland_screenshot` captures app content. `fland_ui_input` uses image pixels.

```json
{"action":"drag","screenshotId":"FRESH_ID","point":{"x":200,"y":150},"to":{"x":320,"y":150},"durationMs":400}
```

![Drag example · same height — Start · 200, 150, Move right · 120 pixels, End · 320, 150](images/ai-map-2.svg)

Other actions — move, click, scroll, type, key. Use fresh returned screenshot ID after each action. IDs expire after two minutes. Recapture after resize, zoom, navigation or async changes. Native OS pickers and account windows need local interaction.
