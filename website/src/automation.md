# Automate board events

## Reward low funds once per visit
An automation is a rule that runs when something happens. The **trigger** decides when to check, the **condition** decides who qualifies and the **actions** make the change. Here a player short of money gets enough for a 50-coin gate.

1. Select an Event in **Build** and choose **＋ Automation**. This opens **Design → Automations**. To reopen a linked rule, select its name on the step. Name rule **Travel fund**. Enable.
2. Set trigger `node.enter`. Add condition player money below 50.
3. Add money adjustment +50. Add toast explaining reward. Set cooldown 10,000 ms to prevent immediate repeats.
4. Test in separate runs with 20, 50 and 60 coins. Only 20 qualifies and becomes 70. Exactly 50 fails the “below 50” check. Place the Event before the fork so the player receives the money before choosing a road.

![Travel fund adds 50 coins to a balance of 20. The player sees 70.](images/automation-1.svg)

## Build other rules
Start from a template or a blank rule. Use **Node** to watch one tile. Use **Global** for a rule that should respond anywhere in the session.

- **All** requires every condition. With “money below 50” and “no shield,” a player with 20 coins and a shield fails. **Any** lets the same player qualify on money alone. Inverting one condition reverses just that check.
- **Delay** makes an action wait. **Cooldown** limits how soon the rule can fire again. Travel fund pays immediately, then ignores repeat visits for ten seconds.
- Put the reward before the message. If the reward fails, stop the remaining steps so players never see a false success message. Stop after a match if later rules should ignore the same event.

![A second visit five seconds after Travel fund fires gives no reward. At 12 seconds the same balance qualifies again.](images/automation-clock.svg)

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

![After ten seconds without an override, switch to Night. Clear it on exit.](images/automation-2.svg)

Validate again after editing IDs. Avoid rules repeatedly triggering their own state changes. Keep free exit when changing paths. [Edit with AI](ai-map.md).
