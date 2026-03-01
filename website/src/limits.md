# Playlist fields and defaults

Schema defaults below. Presets, skills, saves and editor values can override them.

![One normal round raises the balance from 120 to 170 and adds 100 points.](images/limits-1.svg)

| Field | Default or range |
|---|---|
| Linear board | 1–500 fields in Workshop. Start and End extra. |
| Required level | 1–1,000,000 when set. Solo only. |
| Save mode | No Saves |
| Dice | 1–6. Allowed 1–20. Minimum cannot exceed maximum. |
| Round start delay | 20 seconds. Range 0–300. |
| Perk offer | 35% per completion. 3 choices by default. |
| Interjections | 1 per trigger. Min and max each 1–5. |
| Intermediary chance | 10% initial. +2 percentage points. Cap 100%. |
| Anti-perk chance | 10% initial. +1.5 percentage points. Cap 75%. |
| Reset after trigger | Off for both |
| Pause overflow | Optional. Each cap 1–99. |
| Interjections during cum rounds | Disabled |
| Free final pauses | Off |
| Base score additions | 100 per completed round, 30 per intermediary, 25 per active anti-perk, 420 per successful cum round |
| Graph branch timeout | 12 seconds. Range 1–30. |
| Transition countdown | Above 0 through 15 seconds. Overline up to 50 characters. |
| Endless | Initial 50 nodes. Extend by 25. Safe point every 25, perk interval 5. |
| Local video read-ahead | 30 seconds. Range 0–120. 0 disables extra buffering. |
| Buffer per local stream | 300 MiB. Range 8–1024 MiB. |
| Playlist file | `f-land.playlist` wrapper v1 or v2. Playlist config v4. |

![A completed normal round with one intermediary and one active anti-perk adds 155 base points.](images/limits-score.svg)

Workshop shows percentages and seconds. Config stores probabilities as fractions and many times as milliseconds. 35% becomes `0.35`. 20 seconds becomes `20000` ms.
