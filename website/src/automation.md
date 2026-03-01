# Automate board events

## Reward low funds once per visit
1. Select an Event in **Build** and choose **＋ Automation**. This opens **Design → Automations**. To reopen a linked rule, select its name on the step. Name rule **Travel fund**. Enable.
2. Set trigger `node.enter`. Add condition player money below 50.
3. Add money adjustment +50. Add toast explaining reward. Set cooldown 10,000 ms to prevent immediate repeats.
4. Test with 20, then 60. First balance becomes 70. Second stays 60.

![Travel fund · matching visit — Enter · 20 coins, Check · 20 below 50, Adjust · Add 50, Toast · 70 coins](images/automation-1.svg)

## Build other rules
Start from template or blank rule. **Global** watches session. **Node** scopes rule to tile. Choose one trigger. Group conditions with all or any. Invert individual checks. Order actions. Set delay per step and cooldown per rule. Choose whether later steps continue on error. Stop after match to prevent later matching rules on same event.

| Trigger family | Events |
|---|---|
| Node | Enter, leave, stay once or repeatedly after delay |
| Player | Perk, anti-perk, shield, money or score change. Pause or skip used |
| Round | Queued, started, ended, skipped |
| Music | Track started, ended, paused, resumed |
| Session | Rest started, rest elapsed, turn started |
| Branch | Choice started or resolved |

Check current or triggering node, perk ownership, balance, score, shield rounds, rest time/state, round state, music state, track, background override or rule cooldown.

Actions can pause/resume/set rest, grant controls, adjust money or score, apply/remove effects, play/pause/resume/stop/advance music, set loop, change/clear background, show toast, add/remove/patch nodes or edges, change start, enable/disable rules and change cooldowns.

![Example · delayed scene change — Stay · 10 seconds, Check · No override, Set preset · Night, Leave rule · Clear override](images/automation-2.svg)

Validate again after editing IDs. Avoid rules repeatedly triggering their own state changes. Keep free exit when changing paths. [Edit with AI](ai-map.md).
