# Super, Escape and empty workspaces

[GNOME Help](https://help.gnome.org/gnome-help/shell-keyboard-shortcuts.html) describes **Super** as a toggle between Activities and the desktop. **Super+A** shows applications. In [Foresight issue #16](https://github.com/pesader/gnome-shell-extension-foresight/issues/16), a user reported that pressing Super out of habit after entering an empty workspace dismissed the overview that Foresight had just opened. They wanted that press to open the app grid while preserving mouse dismissal.

## Decision

[Issue #5](https://github.com/gabrielpalassi/ForesightReborn/issues/5) proposes keeping Activities open on empty workspaces. Foresight Reborn applies that behavior by default. The grid can stay open across workspace switches, so dismissal uses the current workspace. An empty workspace returns to Activities and an occupied one returns to the desktop.

Super opens the grid from either the desktop or Activities. Both Super and Escape dismiss the grid. Escape clears active search first, preserving the user's previous view. Super dismisses search directly. The [workspace tests](../tests/workspace.test.js) cover these paths.

## Implementation notes

[GNOME Shell’s overlay key handler](https://github.com/GNOME/gnome-shell/blob/gnome-51/js/ui/overviewControls.js) checks Sticky Keys before dispatching Super to either `toggle` or `_shiftState`. The [extension](../src/extension.js) checks the display's `overlay-key` signal to distinguish Super from clicks and other keybindings. It also filters the desktop out of the vertical swipe destinations while the workspace is empty.

## Comparison on GNOME Shell 51.2

Before the occupancy rule was introduced, two isolated sessions ran the same branch with and without the toggle override. Both used a virtual keyboard after entering an empty workspace and waiting for Activities to settle.

| Input                                   | Native toggle                    | Original override                     |
| --------------------------------------- | -------------------------------- | ------------------------------------- |
| Tap Super, then type `f` 100 ms later   | Desktop visible, search inactive | Search active with `f` in the entry   |
| Press Escape after that sequence        | Remains on desktop               | Clears search and returns to the grid |
| Press Super+A from automatic Activities | App grid                         | App grid                              |
| Press Escape twice from the grid        | Activities, then desktop         | Activities, then desktop              |

This comparison motivated keeping Super as a way into the grid. It tested the original override only. It did not measure how often people intend either action.
